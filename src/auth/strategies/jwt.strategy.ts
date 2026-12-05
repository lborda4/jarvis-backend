import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { AuthenticatedUserResolverService } from '../services/authenticated-user-resolver.service';
import {
  AuthenticatedUser,
  AuthTokenPayload,
} from '../interfaces/jwt-payload.interface';
import { AppConfiguration } from '../../config/configuration';
import type { Request } from 'express';
import { isPanelRequest } from '../helpers/panel-request.helper';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService<AppConfiguration, true>,
    private readonly authenticatedUserResolverService: AuthenticatedUserResolverService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      passReqToCallback: true,
      secretOrKey: configService.get('jwt.accessSecret', { infer: true }),
    });
  }

  validate(request: Request, payload: AuthTokenPayload): Promise<AuthenticatedUser> {
    return this.authenticatedUserResolverService.resolve(payload, { panel: isPanelRequest(request) });
  }
}
