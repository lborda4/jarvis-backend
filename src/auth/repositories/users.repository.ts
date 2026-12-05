import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../entities/user.entity';

export type AuthenticationUser = Pick<User, 'id' | 'email' | 'active' | 'role' | 'passwordChangedAt'>;

@Injectable()
export class UsersRepository {
  constructor(
    @InjectRepository(User)
    private readonly repository: Repository<User>,
  ) {}

  findById(id: string): Promise<User | null> {
    return this.repository.findOne({ where: { id } });
  }

  findForAuthentication(id: string): Promise<AuthenticationUser | null> {
    return this.repository.findOne({
      where: { id },
      select: { id: true, email: true, active: true, role: true, passwordChangedAt: true },
    });
  }

  findByEmail(email: string): Promise<User | null> {
    return this.repository.findOne({
      where: { email: email.trim().toLowerCase() },
    });
  }

  create(data: Pick<User, 'name' | 'email' | 'password' | 'active'>): User {
    return this.repository.create({
      ...data,
      email: data.email.trim().toLowerCase(),
    });
  }

  save(user: User): Promise<User> {
    return this.repository.save(user);
  }
}
