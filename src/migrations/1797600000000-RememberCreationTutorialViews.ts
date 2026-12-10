import type { MigrationInterface, QueryRunner } from 'typeorm';

export class RememberCreationTutorialViews1797600000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE IF NOT EXISTS user_creation_tutorial_views (
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tutorial_kind varchar(16) NOT NULL CHECK (tutorial_kind IN ('sales', 'credit', 'product')),
      seen_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, tutorial_kind)
    )`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE IF EXISTS user_creation_tutorial_views');
  }
}
