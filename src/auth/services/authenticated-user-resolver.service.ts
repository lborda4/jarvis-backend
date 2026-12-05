import { canAccessSharedDemo } from '../helpers/shared-demo-access.helper';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { UsersRepository } from '../repositories/users.repository';
import { UserCompaniesRepository } from '../repositories/user-companies.repository';
import {
  AuthenticatedUser,
  AuthTokenPayload,
} from '../interfaces/jwt-payload.interface';
import { resolveActiveCompanyId } from '../helpers/authenticated-company.helper';
import { isSessionIssuedBeforePasswordChange } from '../helpers/password-reset.helper';
import { UserRole } from '../enums/user-role.enum';

/**
 * Resuelve un AuthTokenPayload (ya verificado/firmado válido) a un
 * AuthenticatedUser — extraído de JwtStrategy.validate() para poder
 * reusarlo fuera del pipeline HTTP de Passport, concretamente desde el
 * handshake de WebSocket (ver WsAuthService), sin duplicar la lógica de
 * resolución de usuario/empresa.
 */
@Injectable()
export class AuthenticatedUserResolverService {
  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly userCompaniesRepository: UserCompaniesRepository,
  ) {}

  async resolve(payload: AuthTokenPayload, options: { panel?: boolean } = {}): Promise<AuthenticatedUser> {
    if (payload.type !== 'access') {
      throw new UnauthorizedException('Token de acceso inválido.');
    }

    const requestedCompanyId = payload.companyId?.trim() ?? '';

    // Administradores y asesores pueden iniciar sesión sin empresa.
    if (!requestedCompanyId || options.panel) {
      const user = await this.usersRepository.findForAuthentication(payload.sub);

      if (!user?.active) {
        throw new UnauthorizedException('Usuario inactivo o no encontrado.');
      }

      this.assertSessionCurrent(user.passwordChangedAt, payload.iat);

      if (options.panel && (user.role === UserRole.ADMIN || user.role === UserRole.ADVISOR)) {
        return {
          ...(user.role === UserRole.ADVISOR ? { role: user.role } : {}),
          userId: user.id, email: user.email, companyId: null,
        };
      }

      if (!requestedCompanyId) {
        resolveActiveCompanyId(
          payload.companyId,
          user.role,
          'El token no contiene una empresa activa válida.',
        );

        return {
          ...(user.role === UserRole.ADVISOR ? { role: user.role } : {}),
          userId: user.id,
          email: user.email,
          companyId: null,
        };
      }
    }

    // Con empresa: un único query trae usuario + vínculo + empresa juntos,
    // en vez de dos consultas separadas en cada request autenticado.
    const userCompany =
      await this.userCompaniesRepository.findForAuthentication(
        payload.sub,
        requestedCompanyId,
      );

    if (!userCompany?.user?.active) {
      throw new UnauthorizedException('Usuario inactivo o no encontrado.');
    }

    this.assertSessionCurrent(userCompany.user.passwordChangedAt, payload.iat);

    resolveActiveCompanyId(requestedCompanyId, userCompany.user.role,
      'El token no contiene una empresa activa válida.');

    if (!userCompany.company || (userCompany.company.isDemo && !canAccessSharedDemo(userCompany.user.role))) {
      throw new UnauthorizedException(
        'La empresa activa del token no está asociada al usuario.',
      );
    }

    return {
      ...(userCompany.user.role === UserRole.ADVISOR ? { role: userCompany.user.role } : {}),
      userId: userCompany.user.id,
      email: userCompany.user.email,
      companyId: userCompany.companyId,
    };
  }

  private assertSessionCurrent(
    passwordChangedAt: Date | null | undefined,
    issuedAtSeconds: number | undefined,
  ): void {
    if (isSessionIssuedBeforePasswordChange(passwordChangedAt, issuedAtSeconds)) {
      throw new UnauthorizedException('La sesión expiró. Vuelve a iniciar sesión.');
    }
  }
}
