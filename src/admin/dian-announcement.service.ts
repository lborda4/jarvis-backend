import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';

export interface DianAnnouncement {
  active: boolean;
  severity: 'warning' | 'error';
  title: string;
  message: string;
  version: number;
  updatedAt: string;
}
export interface SaveDianAnnouncement { active: boolean; severity: 'warning' | 'error'; title: string; message: string; expectedVersion: number }

@Injectable()
export class DianAnnouncementService {
  constructor(private readonly dataSource: DataSource) {}

  private map(row: Record<string, unknown>): DianAnnouncement {
    return { active: row.active === true, severity: row.severity as 'warning' | 'error', title: String(row.title), message: String(row.message), version: Number(row.version), updatedAt: new Date(row.updatedAt as string | Date).toISOString() };
  }

  async getAdmin(): Promise<DianAnnouncement> {
    const [row] = await this.dataSource.query('SELECT active,severity,title,message,version,updated_at AS "updatedAt" FROM dian_service_announcement WHERE id=1');
    if (!row) throw new NotFoundException('La configuración del aviso DIAN no está disponible.');
    return this.map(row);
  }

  async getPublished(): Promise<{ announcement: DianAnnouncement | null }> {
    const [row] = await this.dataSource.query('SELECT active,severity,title,message,version,updated_at AS "updatedAt" FROM dian_service_announcement WHERE id=1 AND active=true');
    return { announcement: row ? this.map(row) : null };
  }

  async save(request: SaveDianAnnouncement, actorId: string): Promise<DianAnnouncement> {
    if (!request || typeof request.active !== 'boolean' || !['warning', 'error'].includes(request.severity) || typeof request.title !== 'string' || typeof request.message !== 'string'
      || !request.title.trim() || request.title.trim().length > 120 || !request.message.trim() || request.message.trim().length > 1500
      || !Number.isSafeInteger(request.expectedVersion) || request.expectedVersion < 0 || request.expectedVersion > 2147483646) throw new BadRequestException('Revisa el título, mensaje y estado del aviso DIAN.');
    const result = await this.dataSource.query(
      'UPDATE dian_service_announcement SET active=$1,severity=$2,title=$3,message=$4,version=version+1,updated_at=now(),updated_by=$5 WHERE id=1 AND version=$6 RETURNING active,severity,title,message,version,updated_at AS "updatedAt"',
      [request.active, request.severity, request.title.trim(), request.message.trim(), actorId, request.expectedVersion],
    );
    const [row] = Array.isArray(result[0]) ? result[0] : result;
    if (!row) throw new ConflictException('Otro administrador cambió el aviso. Recarga la configuración antes de guardar.');
    return this.map(row);
  }
}
