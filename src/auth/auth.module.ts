import { Module, forwardRef } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthController } from './auth.controller';
import { CreationTutorialsController } from './creation-tutorials.controller';
import { AuthService } from './auth.service';
import { Advisor } from './entities/advisor.entity';
import { AdvisorAccountService } from './services/advisor-account.service';
import { AdvisorAccessGuard } from './guards/advisor-access.guard';
import { UserCompany } from './entities/user-company.entity';
import { User } from './entities/user.entity';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { UserCompaniesRepository } from './repositories/user-companies.repository';
import { UsersRepository } from './repositories/users.repository';
import { JwtStrategy } from './strategies/jwt.strategy';
import { AuthenticatedUserResolverService } from './services/authenticated-user-resolver.service';
import { PasswordResetService } from './services/password-reset.service';
import { ResendMailService } from './services/resend-mail.service';
import { RegistrationInvitationService } from './services/registration-invitation.service';
import { WsAuthService } from './services/ws-auth.service';
import { AppConfiguration } from '../config/configuration';
import { RutParserService } from '../admin/rut-parser.service';
import { PlanModule } from '../plan/plan.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, UserCompany, Advisor]),
    forwardRef(() => PlanModule),
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<AppConfiguration, true>) => ({
        secret: configService.get('jwt.accessSecret', { infer: true }),
      }),
    }),
  ],
  controllers: [AuthController, CreationTutorialsController],
  providers: [
    AuthService,
    AdvisorAccountService,
    PasswordResetService,
    ResendMailService,
    RegistrationInvitationService,
    UsersRepository,
    UserCompaniesRepository,
    RutParserService,
    JwtStrategy,
    AuthenticatedUserResolverService,
    WsAuthService,
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    { provide: APP_GUARD, useClass: AdvisorAccessGuard },
  ],
  exports: [
    AdvisorAccountService,
    RegistrationInvitationService,
    AuthService,
    UsersRepository,
    UserCompaniesRepository,
    JwtModule,
    AuthenticatedUserResolverService,
    WsAuthService,
  ],
})
export class AuthModule {}
