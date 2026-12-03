import { Body, Controller, Get, Header, Put, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { AdminGuard } from './guards/admin.guard';
import { DianAnnouncementService, type SaveDianAnnouncement } from './dian-announcement.service';

@Controller('admin/service-announcements/dian')
@UseGuards(AdminGuard)
export class AdminDianAnnouncementController {
  constructor(private readonly service: DianAnnouncementService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  get() { return this.service.getAdmin(); }
  @Put()
  save(@Body() request: SaveDianAnnouncement, @CurrentUser() user: AuthenticatedUser) { return this.service.save(request, user.userId); }
}

// Authentication is enforced by the global JWT guard; only published content is exposed here.
@Controller('service-announcements/dian')
export class DianAnnouncementController {
  constructor(private readonly service: DianAnnouncementService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  get() { return this.service.getPublished(); }
}
