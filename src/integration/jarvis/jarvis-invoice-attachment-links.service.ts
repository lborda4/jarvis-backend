import {
  BadGatewayException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DataSource } from 'typeorm';
import { resolveAppPublicOrigin } from '../../auth/helpers/password-reset.helper';
import type { AppConfiguration } from '../../config/configuration';
import type {
  InvoiceAttachmentMetadata,
  StoredInvoiceAttachment,
} from './helpers/jarvis-invoice-attachment.helper';

const LINK_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
interface AttachmentAccess {
  purpose: 'invoice-attachment';
  companyId: string;
  documentId: string;
  expiresAt: number;
}

@Injectable()
export class JarvisInvoiceAttachmentLinksService {
  constructor(
    private readonly config: ConfigService<AppConfiguration, true>,
    private readonly source: DataSource,
  ) {}

  create(companyId: string, documentId: string): string {
    const origin = resolveAppPublicOrigin(
      this.config.get('passwordResetMail.appPublicUrl', { infer: true }),
    );
    if (!origin)
      throw new BadGatewayException(
        'Falta configurar APP_PUBLIC_URL para compartir los archivos adjuntos.',
      );
    if (!UUID.test(companyId) || !UUID.test(documentId))
      throw new BadGatewayException(
        'No se pudo crear el enlace del archivo adjunto.',
      );
    const access: AttachmentAccess = {
      purpose: 'invoice-attachment',
      companyId,
      documentId,
      expiresAt: Date.now() + LINK_LIFETIME_MS,
    };
    const payload = Buffer.from(JSON.stringify(access)).toString('base64url');
    return `${origin}/archivos-adjuntos/${payload}.${this.signature(payload)}`;
  }

  async metadata(
    token: string,
  ): Promise<InvoiceAttachmentMetadata & { expiresAt: string }> {
    const access = this.verify(token);
    const [row] = await this.source.query(
      `SELECT jsonb_build_object('name', source_request->'attachment'->>'name',
      'mimeType', source_request->'attachment'->>'mimeType', 'size', source_request->'attachment'->'size') AS attachment
      FROM jarvis_sales_invoices WHERE company_id=$1 AND id=$2 AND source_request->'attachment'->>'dataBase64' IS NOT NULL`,
      [access.companyId, access.documentId],
    );
    if (!row?.attachment?.name)
      throw new NotFoundException(
        'Este archivo adjunto ya no está disponible.',
      );
    return {
      name: row.attachment.name,
      mimeType: row.attachment.mimeType,
      size: row.attachment.size,
      expiresAt: new Date(access.expiresAt).toISOString(),
    };
  }

  async file(token: string): Promise<StoredInvoiceAttachment> {
    const access = this.verify(token);
    const [row] = await this.source.query(
      `SELECT source_request->'attachment' AS attachment
      FROM jarvis_sales_invoices WHERE company_id=$1 AND id=$2`,
      [access.companyId, access.documentId],
    );
    const attachment = row?.attachment as StoredInvoiceAttachment | undefined;
    if (
      !attachment?.dataBase64 ||
      !attachment.name ||
      !['application/pdf', 'image/jpeg', 'image/png'].includes(
        attachment.mimeType,
      )
    ) {
      throw new NotFoundException(
        'Este archivo adjunto ya no está disponible.',
      );
    }
    return attachment;
  }

  private signature(payload: string): string {
    const secret = this.config.get('jwt.accessSecret', { infer: true });
    if (!secret)
      throw new BadGatewayException(
        'No se pudo configurar el acceso al archivo adjunto.',
      );
    // A separate signing domain prevents these capabilities from being used as session tokens.
    return createHmac('sha256', secret)
      .update('jarvis-invoice-attachment-v1\0' + payload)
      .digest('base64url');
  }

  private verify(token: string): AttachmentAccess {
    const invalid = () =>
      new NotFoundException(
        'El enlace de archivos adjuntos no es válido o ha vencido. Solicita un nuevo correo al emisor.',
      );
    if (
      typeof token !== 'string' ||
      token.length > 2048 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token)
    )
      throw invalid();
    const [payload, signature] = token.split('.');
    const actual = Buffer.from(signature);
    const expected = Buffer.from(this.signature(payload));
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
      throw invalid();
    try {
      const access = JSON.parse(
        Buffer.from(payload, 'base64url').toString('utf8'),
      ) as AttachmentAccess;
      if (
        access.purpose !== 'invoice-attachment' ||
        !UUID.test(access.companyId) ||
        !UUID.test(access.documentId) ||
        !Number.isSafeInteger(access.expiresAt) ||
        access.expiresAt <= Date.now()
      )
        throw invalid();
      return access;
    } catch {
      throw invalid();
    }
  }
}
