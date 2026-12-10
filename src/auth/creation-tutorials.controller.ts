import { BadRequestException, Body, Controller, Param, Post } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { CurrentUser } from './decorators/current-user.decorator';
import type { AuthenticatedUser } from './interfaces/jwt-payload.interface';

@Controller('auth/tutorials')
export class CreationTutorialsController {
  constructor(private readonly db: DataSource) {}

  @Post(':kind/view')
  async view(@CurrentUser() user: AuthenticatedUser, @Param('kind') kind: string,
    @Body() request?: { seenLocally?: unknown }): Promise<{ show: boolean }> {
    if (!['sales', 'credit', 'product'].includes(kind)) throw new BadRequestException('Tutorial desconocido.');
    if (request?.seenLocally !== undefined && typeof request.seenLocally !== 'boolean')
      throw new BadRequestException('El estado del tutorial debe ser verdadero o falso.');
    // The unique key arbitrates simultaneous visits from different computers.
    // Only the first request may open the tutorial automatically.
    const inserted: unknown[] = await this.db.query(
      `INSERT INTO user_creation_tutorial_views (user_id, tutorial_kind)
       VALUES ($1, $2) ON CONFLICT (user_id, tutorial_kind) DO NOTHING RETURNING tutorial_kind`,
      [user.userId, kind],
    );
    return { show: inserted.length === 1 && request?.seenLocally !== true };
  }
}
