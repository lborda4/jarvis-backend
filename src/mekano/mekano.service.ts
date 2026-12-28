import { MEKANO_FIXED_FIELDS as fixed } from './mekano-fixed-fields';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  StreamableFile,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import {
  DEFAULT_MEKANO_SETTINGS,
  type MekanoAccount,
  type MekanoNumber,
  type MekanoRule,
  type MekanoSettings,
  type MekanoSource,
} from './mekano.types';
import {
  mekanoBoolean,
  mekanoCode,
  mekanoNit,
  mekanoText,
  validateMekanoSettings,
} from './mekano.validation';
import { reviewMekanoDocument, validMekanoDate } from './mekano-review';
import { buildMekanoWorkbook } from './mekano-workbook';

const PRODUCT = 'MEKANO_TEMPLATE';
const UUID = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
export interface MekanoFilters {
  search?: string;
  from?: string;
  to?: string;
  page?: string;
}

@Injectable()
export class MekanoService {
  constructor(private readonly db: DataSource) {}

  async catalog() {
    const [product] = await this.db.query(
      'SELECT code,name,price_cop AS "priceCop",billing_mode AS "billingMode",active FROM jarvis_addon_products WHERE code=$1',
      [PRODUCT],
    );
    if (!product)
      throw new NotFoundException(
        'El producto Plantilla Mekano aún no está instalado.',
      );
    return {
      ...product,
      priceCop: Number(product.priceCop),
      provider: 'JARVIS',
    };
  }
  async status(companyId: string) {
    const product = await this.catalog();
    const [access] = await this.db.query(
      'SELECT active,expires_at,activated_at FROM mekano_company_access WHERE company_id=$1',
      [companyId],
    );
    const [primary] = await this.db.query(
      "SELECT EXISTS(SELECT 1 FROM integrations WHERE company_id=$1 AND active=true AND plan_id IS NOT NULL AND provider IN ('JARVIS','SIIGO')) AS has_primary_plan",
      [companyId],
    );
    return {
      product,
      standalone: primary?.has_primary_plan === false,
      enabled: Boolean(
        product.active &&
        access?.active &&
        access.expires_at &&
        new Date(access.expires_at).getTime() > Date.now(),
      ),
      canRead: Boolean(access),
      expiresAt: access?.expires_at ?? null,
      activatedAt: access?.activated_at ?? null,
    };
  }
  private async access(
    companyId: string,
    write = false,
    manager = this.db.manager,
  ) {
    const [row] = await manager.query(
      `SELECT c.nit,a.active,a.expires_at,p.active AS product_active FROM companies c
      JOIN mekano_company_access a ON a.company_id=c.id JOIN jarvis_addon_products p ON p.code=a.product_code WHERE c.id=$1`,
      [companyId],
    );
    if (!row)
      throw new ForbiddenException(
        'Esta empresa no tiene contratado Plantilla Mekano.',
      );
    if (
      write &&
      (!row.active ||
        !row.product_active ||
        !row.expires_at ||
        new Date(row.expires_at).getTime() <= Date.now())
    )
      throw new ForbiddenException(
        'Plantilla Mekano está inactiva o vencida. Renueva el producto para guardar cambios o exportar.',
      );
    return row as { nit: string };
  }
  private async write<T>(
    companyId: string,
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(async (manager) => {
      await manager.query(
        "SELECT pg_advisory_xact_lock(hashtext('mekano:' || $1))",
        [companyId],
      );
      await this.access(companyId, true, manager);
      return work(manager);
    });
  }
  private async configuration(companyId: string, manager = this.db.manager) {
    const [saved] = await manager.query(
      'SELECT settings,next_number FROM mekano_settings WHERE company_id=$1',
      [companyId],
    );
    const accounts: MekanoAccount[] = await manager.query(
      'SELECT code,name,reference,active FROM mekano_accounts WHERE company_id=$1 ORDER BY code',
      [companyId],
    );
    const rules: (MekanoRule & { party_nit: string; party_name: string })[] =
      await manager.query(
        'SELECT party_nit,party_name,classification,account_code FROM mekano_party_rules WHERE company_id=$1 ORDER BY party_name,party_nit',
        [companyId],
      );
    const overrides: (MekanoRule & { document_id: string })[] =
      await manager.query(
        'SELECT document_id,classification,account_code,document_kind FROM mekano_document_overrides WHERE company_id=$1',
        [companyId],
      );
    return {
      settings: {
        ...((saved?.settings as MekanoSettings) ?? structuredClone(DEFAULT_MEKANO_SETTINGS)),
        seller: fixed.seller, costCenter: fixed.costCenter, userCode: fixed.userCode,
      },
      nextNumber: Number(saved?.next_number ?? 1),
      accounts,
      rules,
      overrides,
    };
  }
  async state(companyId: string) {
    await this.access(companyId);
    const data = await this.configuration(companyId);
    return {
      settings: data.settings,
      nextNumber: data.nextNumber,
      accounts: data.accounts,
      rules: data.rules,
    };
  }
  async saveSettings(
    companyId: string,
    input: { settings?: unknown; nextNumber?: unknown },
  ) {
    const settings = validateMekanoSettings(input?.settings);
    const next = input?.nextNumber;
    if (
      typeof next !== 'number' ||
      !Number.isSafeInteger(next) ||
      next < 1 ||
      next > 9999999999
    )
      throw new BadRequestException(
        'Indica un consecutivo entre 1 y 9999999999.',
      );
    return this.write(companyId, async (manager) => {
      const [max] = await manager.query(
        'SELECT max(number) AS last FROM mekano_document_numbers WHERE company_id=$1',
        [companyId],
      );
      if (max?.last != null && next <= Number(max.last))
        throw new BadRequestException(
          'El consecutivo debe superar los números ya reservados por esta empresa.',
        );
      await manager.query(
        `INSERT INTO mekano_settings(company_id,settings,next_number) VALUES($1,$2::jsonb,$3)
        ON CONFLICT(company_id) DO UPDATE SET settings=EXCLUDED.settings,next_number=EXCLUDED.next_number,updated_at=now()`,
        [companyId, JSON.stringify(settings), next],
      );
      return { settings, nextNumber: next };
    });
  }
  async saveAccount(
    companyId: string,
    input: {
      code?: unknown;
      name?: unknown;
      reference?: unknown;
      active?: unknown;
    },
  ) {
    const code = mekanoCode(input?.code, 'Código de cuenta', 30),
      name = mekanoText(input?.name, 'Nombre de cuenta', 150);
    const reference = mekanoCode(input?.reference, 'Referencia de Mekano', 20),
      active = mekanoBoolean(input?.active, 'Cuenta activa');
    return this.write(companyId, async (manager) => {
      const [row] = await manager.query(
        `INSERT INTO mekano_accounts(company_id,code,name,reference,active) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(company_id,code) DO UPDATE SET name=EXCLUDED.name,reference=EXCLUDED.reference,active=EXCLUDED.active,updated_at=now()
        RETURNING code,name,reference,active`,
        [companyId, code, name, reference, active],
      );
      return row;
    });
  }
  private async validateRule(
    companyId: string,
    input: { classification?: unknown; accountCode?: unknown },
    manager: EntityManager,
  ): Promise<MekanoRule> {
    if (!['MERCHANDISE', 'EXPENSE'].includes(String(input?.classification)))
      throw new BadRequestException('Selecciona mercancía o gasto.');
    const classification = input.classification as MekanoRule['classification'];
    let account: string | null = null;
    if (classification === 'EXPENSE') {
      account = mekanoCode(input.accountCode, 'Cuenta del gasto', 30);
      const [found] = await manager.query(
        'SELECT code FROM mekano_accounts WHERE company_id=$1 AND code=$2 AND active=true',
        [companyId, account],
      );
      if (!found)
        throw new BadRequestException(
          'Selecciona una cuenta activa de esta empresa.',
        );
    }
    return { classification, account_code: account };
  }
  async saveParty(
    companyId: string,
    input: {
      partyNit?: unknown;
      partyName?: unknown;
      classification?: unknown;
      accountCode?: unknown;
    },
  ) {
    const nit = mekanoNit(input?.partyNit);
    if (!nit || nit.length > 15)
      throw new BadRequestException(
        'Indica la identificación del tercero sin dígito de verificación.',
      );
    const name = mekanoText(input?.partyName, 'Nombre del tercero', 200);
    return this.write(companyId, async (manager) => {
      const rule = await this.validateRule(companyId, input, manager);
      const [saved] = await manager.query(
        `INSERT INTO mekano_party_rules(company_id,party_nit,party_name,classification,account_code) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(company_id,party_nit) DO UPDATE SET party_name=EXCLUDED.party_name,classification=EXCLUDED.classification,account_code=EXCLUDED.account_code,updated_at=now()
        RETURNING party_nit,party_name,classification,account_code`,
        [companyId, nit, name, rule.classification, rule.account_code],
      );
      return saved;
    });
  }
  async saveOverride(
    companyId: string,
    id: string,
    input: {
      classification?: unknown;
      accountCode?: unknown;
      documentKind?: unknown;
      reset?: unknown;
    },
  ) {
    return this.write(companyId, async (manager) => {
      const [doc] = await manager.query(
        'SELECT id FROM mekano_documents WHERE company_id=$1 AND id=$2 AND deleted_at IS NULL',
        [companyId, id],
      );
      if (!doc)
        throw new NotFoundException('Documento no encontrado en esta empresa.');
      if (input?.reset === true) {
        await manager.query(
          'DELETE FROM mekano_document_overrides WHERE company_id=$1 AND document_id=$2',
          [companyId, id],
        );
        return { saved: true };
      }
      const rule = await this.validateRule(companyId, input, manager);
      const kind =
        input.documentKind == null || input.documentKind === ''
          ? null
          : String(input.documentKind);
      if (
        kind &&
        !['INVOICE', 'CREDIT_NOTE', 'DEBIT_NOTE', 'SUPPORT_DOCUMENT'].includes(
          kind,
        )
      )
        throw new BadRequestException(
          'Selecciona un tipo de documento válido.',
        );
      await manager.query(
        `INSERT INTO mekano_document_overrides(company_id,document_id,classification,account_code,document_kind) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(company_id,document_id) DO UPDATE SET classification=EXCLUDED.classification,account_code=EXCLUDED.account_code,document_kind=EXCLUDED.document_kind,updated_at=now()`,
        [companyId, id, rule.classification, rule.account_code, kind],
      );
      return { saved: true };
    });
  }
  private filters(companyId: string, input: MekanoFilters) {
    const from = input.from || null,
      to = input.to || null;
    if (
      (from && !validMekanoDate(from)) ||
      (to && !validMekanoDate(to)) ||
      (from && to && from > to)
    )
      throw new BadRequestException('Revisa el rango de fechas.');
    const search = String(input.search ?? '')
      .trim()
      .slice(0, 200)
      .replace(/[\\%_]/g, '\\$&');
    return {
      sql: `company_id=$1 AND deleted_at IS NULL AND ($2='' OR invoice_number ILIKE '%'||$2||'%' OR supplier_name ILIKE '%'||$2||'%' OR supplier_nit ILIKE '%'||$2||'%') AND ($3::date IS NULL OR issue_date >= $3::date) AND ($4::date IS NULL OR issue_date <= $4::date)`,
      args: [companyId, search, from, to],
    };
  }
  private async reviews(
    companyId: string,
    sources: MekanoSource[],
    manager = this.db.manager,
  ) {
    const company = await this.access(companyId, false, manager);
    const data = await this.configuration(companyId, manager);
    const rules = new Map(data.rules.map((row) => [row.party_nit, row])),
      accounts = new Map(data.accounts.map((row) => [row.code, row]));
    const overrides = new Map(
      data.overrides.map((row) => [row.document_id, row]),
    );
    return {
      ...data,
      reviews: sources.map((doc) =>
        reviewMekanoDocument(
          doc,
          company.nit,
          data.settings,
          rules,
          accounts,
          overrides.get(doc.id),
        ),
      ),
    };
  }
  async documents(companyId: string, input: MekanoFilters) {
    await this.access(companyId);
    const { sql, args } = this.filters(companyId, input);
    const [count] = await this.db.query(
      `SELECT count(*)::int AS total FROM mekano_documents WHERE ${sql}`,
      args,
    );
    const limit = 20,
      page = Math.min(
        Math.max(1, Number.parseInt(input.page ?? '1') || 1),
        Math.max(1, Math.ceil(count.total / limit)),
      );
    const sources = await this.db.query(
      `SELECT id,detail FROM mekano_documents WHERE ${sql} ORDER BY issue_date DESC NULLS LAST,id LIMIT 20 OFFSET $5`,
      [...args, (page - 1) * limit],
    );
    const result = await this.reviews(companyId, sources);
    const numbers = await this.db.query(
      'SELECT document_id,document_type,prefix,number FROM mekano_document_numbers WHERE company_id=$1 AND document_id=ANY($2::uuid[])',
      [companyId, sources.map((s) => s.id)],
    );
    const byId = new Map(numbers.map((row) => [row.document_id, row]));
    return {
      items: result.reviews.map((row) => ({
        ...row,
        exported: byId.get(row.id) ?? null,
      })),
      total: count.total,
      page,
      limit,
    };
  }
  private ids(value: unknown): string[] {
    if (
      !Array.isArray(value) ||
      !value.length ||
      value.length > 1000 ||
      value.some((id) => typeof id !== 'string' || !UUID.test(id))
    )
      throw new BadRequestException(
        'Selecciona entre 1 y 1000 documentos válidos.',
      );
    if (new Set(value).size !== value.length)
      throw new BadRequestException(
        'La selección contiene documentos repetidos.',
      );
    return value;
  }
  private async selected(
    companyId: string,
    ids: string[],
    manager = this.db.manager,
  ) {
    const rows: MekanoSource[] = await manager.query(
      'SELECT id,detail FROM mekano_documents WHERE company_id=$1 AND id=ANY($2::uuid[]) AND deleted_at IS NULL ORDER BY issue_date,id FOR SHARE',
      [companyId, ids],
    );
    if (rows.length !== ids.length)
      throw new NotFoundException(
        'Uno o más documentos no están disponibles en esta empresa.',
      );
    return this.reviews(companyId, rows, manager);
  }
  async preview(companyId: string, input: { ids?: unknown }) {
    const ids = this.ids(input?.ids);
    const { reviews } = await this.selected(companyId, ids);
    return {
      items: reviews,
      ready: reviews.every((row) => !row.issues.length),
      documentCount: reviews.length,
      rowCount: reviews.reduce((n, row) => n + row.rows.length, 0),
    };
  }
  async export(companyId: string, userId: string, input: { ids?: unknown }) {
    const ids = this.ids(input?.ids);
    const file = await this.write(companyId, async (manager) => {
      const { reviews, settings, nextNumber } = await this.selected(
        companyId,
        ids,
        manager,
      );
      const pending = reviews.filter((row) => row.issues.length);
      if (pending.length)
        throw new BadRequestException({
          message: 'Resuelve los documentos pendientes antes de exportar.',
          pending: pending.map((row) => ({
            id: row.id,
            invoiceNumber: row.invoiceNumber,
            issues: row.issues,
          })),
        });
      const existing: (MekanoNumber & { document_id: string })[] =
        await manager.query(
          'SELECT document_id,document_type,prefix,number FROM mekano_document_numbers WHERE company_id=$1 AND document_id=ANY($2::uuid[])',
          [companyId, ids],
        );
      const numbers = new Map<string, MekanoNumber>(
        existing.map((row) => [
          row.document_id,
          { ...row, number: Number(row.number) },
        ]),
      );
      let next = nextNumber;
      for (const doc of reviews) {
        const saved = numbers.get(doc.id);
        if (
          saved &&
          (saved.document_type !== doc.documentType ||
            saved.prefix !== settings.prefix)
        )
          throw new BadRequestException(
            `El documento ${doc.invoiceNumber} ya tiene un tipo y prefijo reservados. Conserva los parámetros originales o revisa su carga con el contador.`,
          );
        if (saved) continue;
        if (next > 9999999999)
          throw new BadRequestException(
            'Se agotó el rango de numeración de Mekano.',
          );
        const number = {
          document_type: doc.documentType,
          prefix: settings.prefix,
          number: next++,
        };
        await manager.query(
          'INSERT INTO mekano_document_numbers(company_id,document_id,document_type,prefix,number) VALUES($1,$2,$3,$4,$5)',
          [
            companyId,
            doc.id,
            number.document_type,
            number.prefix,
            number.number,
          ],
        );
        numbers.set(doc.id, number);
      }
      // Generate inside the transaction: a failed file must never consume a consecutive.
      const buffer = await buildMekanoWorkbook(reviews, settings, numbers);
      if (next > 9999999999)
        throw new BadRequestException(
          'El consecutivo supera el máximo permitido.',
        );
      await manager.query(
        'UPDATE mekano_settings SET next_number=$2,updated_at=now() WHERE company_id=$1',
        [companyId, next],
      );
      await manager.query(
        'INSERT INTO mekano_exports(id,company_id,created_by,document_count,row_count) VALUES($1,$2,$3,$4,$5)',
        [
          randomUUID(),
          companyId,
          userId,
          reviews.length,
          reviews.reduce((n, row) => n + row.rows.length, 0),
        ],
      );
      return buffer;
    });
    return new StreamableFile(file, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: 'attachment; filename="plantilla-mekano.xlsx"',
    });
  }
  async history(companyId: string) {
    await this.access(companyId);
    return {
      items: await this.db.query(
        'SELECT id,document_count,row_count,created_at FROM mekano_exports WHERE company_id=$1 ORDER BY created_at DESC LIMIT 50',
        [companyId],
      ),
    };
  }
  async adminCompanies() {
    return {
      product: await this.catalog(),
      items: await this.db
        .query(`SELECT c.id,c.name,c.nit,COALESCE(a.active,false) AS active,a.expires_at,a.activated_at,a.price_cop
      FROM companies c LEFT JOIN mekano_company_access a ON a.company_id=c.id ORDER BY c.name,c.id`),
    };
  }
  async activate(
    companyId: string,
    actorId: string,
    input: { active?: unknown; renew?: unknown; requestId?: unknown },
    transactionManager?: EntityManager,
  ) {
    const active = mekanoBoolean(input?.active, 'Producto activo');
    if (input.renew != null) mekanoBoolean(input.renew, 'Renovar');
    if (typeof input.requestId !== 'string' || !UUID.test(input.requestId))
      throw new BadRequestException(
        'La operación necesita un identificador válido.',
      );
    const activate = async (manager: EntityManager) => {
      await manager.query(
        "SELECT pg_advisory_xact_lock(hashtext('mekano:' || $1))",
        [companyId],
      );
      const [company] = await manager.query(
        'SELECT id FROM companies WHERE id=$1',
        [companyId],
      );
      if (!company) throw new NotFoundException('Empresa no encontrada.');
      const [previous] = await manager.query(
        'SELECT action,price_cop,expires_at FROM mekano_access_events WHERE company_id=$1 AND request_id=$2',
        [companyId, input.requestId],
      );
      if (previous)
        return {
          active: previous.action !== 'DEACTIVATE',
          expiresAt: previous.expires_at,
          priceCop: Number(previous.price_cop),
        };
      const [product] = await manager.query(
        'SELECT price_cop,active FROM jarvis_addon_products WHERE code=$1',
        [PRODUCT],
      );
      if (!product?.active)
        throw new BadRequestException('El producto no está disponible.');
      const [existing] = await manager.query(
        'SELECT active,expires_at FROM mekano_company_access WHERE company_id=$1',
        [companyId],
      );
      const now = new Date();
      let expires = existing?.expires_at ? new Date(existing.expires_at) : null;
      if (active && (!expires || expires <= now || input.renew === true)) {
        expires = expires && expires > now ? expires : new Date(now);
        const month = expires.getUTCMonth();
        expires.setUTCFullYear(expires.getUTCFullYear() + 1);
        if (expires.getUTCMonth() !== month) expires.setUTCDate(0);
      }
      if (!active && !existing)
        throw new BadRequestException(
          'La empresa todavía no tiene este producto.',
        );
      await manager.query(
        `INSERT INTO mekano_company_access(company_id,product_code,active,price_cop,activated_by,expires_at) VALUES($1,$2,$3,$4,$5,$6)
        ON CONFLICT(company_id) DO UPDATE SET active=EXCLUDED.active,price_cop=EXCLUDED.price_cop,expires_at=EXCLUDED.expires_at,updated_at=now()`,
        [companyId, PRODUCT, active, product.price_cop, actorId, expires],
      );
      const action = !active
        ? 'DEACTIVATE'
        : input.renew === true
          ? 'RENEW'
          : 'ACTIVATE';
      const extended =
        active &&
        (!existing?.expires_at ||
          new Date(existing.expires_at).getTime() !== expires?.getTime());
      await manager.query(
        'INSERT INTO mekano_access_events(id,company_id,actor_id,action,request_id,price_cop,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [
          randomUUID(),
          companyId,
          actorId,
          action,
          input.requestId,
          extended ? product.price_cop : 0,
          expires,
        ],
      );
      return {
        active,
        expiresAt: expires,
        priceCop: Number(product.price_cop),
      };
    };
    return transactionManager ? activate(transactionManager) : this.db.transaction(activate);
  }
}
