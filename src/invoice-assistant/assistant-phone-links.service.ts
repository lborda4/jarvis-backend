import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { DataSource } from 'typeorm';
import { InvoiceAssistantCatalog } from './invoice-assistant-catalog.service';

export const linkCodeHash = (code: string) => createHash('sha256').update(code.trim().toUpperCase()).digest('hex');
export function normalizeSenderPhone(value: string) {
  if (typeof value !== 'string' || !/^\+?[1-9]\d{7,14}$/.test(value)) throw new BadRequestException('El número de WhatsApp no es válido.');
  return value.replace(/^\+/, '');
}

@Injectable()
export class AssistantPhoneLinks {
  constructor(private readonly db: DataSource, private readonly catalog: InvoiceAssistantCatalog) {}

  async issue(userId: string, companyId: string) {
    await this.catalog.company(userId, companyId);
    const code = `JARVIS-${randomBytes(6).toString('hex').toUpperCase()}`;
    const result = await this.db.transaction(async manager => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`assistant-link:${userId}`]);
      const [row] = await manager.query(`INSERT INTO invoice_assistant_link_codes(code_hash,user_id,company_id)
        SELECT $1,$2,$3 WHERE (SELECT count(*) FROM invoice_assistant_link_codes WHERE user_id=$2 AND created_at>now()-interval '1 day')<5
        RETURNING expires_at AS "expiresAt"`, [linkCodeHash(code), userId, companyId]);
      if (!row) throw new ConflictException('Ya generaste cinco códigos en las últimas 24 horas. Intenta más tarde.');
      return row;
    });
    return { code, expiresAt: result.expiresAt };
  }

  /** Internal transport entry point only. The future Meta webhook MUST verify its raw-body HMAC signature before calling this method. */
  async redeemFromVerifiedSender(code: string, sender: string) {
    if (typeof code !== 'string' || !/^JARVIS-[A-F0-9]{12}$/i.test(code.trim())) throw new BadRequestException('El código de vinculación no es válido.');
    const phone = normalizeSenderPhone(sender);
    return this.db.transaction(async manager => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`assistant-phone:${phone}`]);
      const [link] = await manager.query(`SELECT l.code_hash,l.user_id AS "userId",l.company_id AS "companyId"
        FROM invoice_assistant_link_codes l JOIN users u ON u.id=l.user_id
        JOIN user_companies uc ON uc.user_id=u.id AND uc.company_id=l.company_id
        JOIN companies c ON c.id=l.company_id
        WHERE l.code_hash=$1 AND l.used_at IS NULL AND l.expires_at>now() AND u.active=true
          AND (NOT c.is_demo OR u.role IN ('admin','advisor')) FOR UPDATE OF l`, [linkCodeHash(code)]);
      if (!link) throw new NotFoundException('El código expiró, ya fue utilizado o el usuario perdió acceso a la empresa.');
      const [saved] = await manager.query(`INSERT INTO invoice_assistant_phone_links(phone,user_id,company_id)
        VALUES($1,$2,$3) ON CONFLICT(phone) DO UPDATE SET company_id=EXCLUDED.company_id,updated_at=now()
        WHERE invoice_assistant_phone_links.user_id=EXCLUDED.user_id RETURNING company_id`, [phone, link.userId, link.companyId]);
      if (!saved) throw new ConflictException('Ese número ya está vinculado a otra cuenta. Desvincúlalo desde su cuenta antes de continuar.');
      await manager.query('UPDATE invoice_assistant_link_codes SET used_at=now() WHERE code_hash=$1', [link.code_hash]);
      return { userId: link.userId, companyId: link.companyId };
    });
  }

  /** Never accepts identity/company from message text. Used only after webhook signature verification. */
  async resolveVerifiedSender(sender: string) {
    const phone = normalizeSenderPhone(sender);
    const [link] = await this.db.query(`SELECT p.user_id AS "userId",p.company_id AS "companyId" FROM invoice_assistant_phone_links p
      JOIN users u ON u.id=p.user_id JOIN user_companies uc ON uc.user_id=u.id AND uc.company_id=p.company_id
      JOIN companies c ON c.id=p.company_id WHERE p.phone=$1 AND u.active=true AND (NOT c.is_demo OR u.role IN ('admin','advisor'))`, [phone]);
    if (!link) throw new NotFoundException('Vincula tu número desde Jarvis antes de crear facturas.');
    await this.catalog.company(link.userId, link.companyId);
    return link as { userId: string; companyId: string };
  }

  async revoke(userId: string, companyId: string) {
    await this.db.query('DELETE FROM invoice_assistant_phone_links WHERE user_id=$1 AND company_id=$2', [userId, companyId]);
    await this.db.query('DELETE FROM invoice_assistant_link_codes WHERE user_id=$1 AND company_id=$2', [userId, companyId]);
    return { revoked: true };
  }
}
