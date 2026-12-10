import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CompleteJarvisNitCheckDigits1797800000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE OR REPLACE FUNCTION jarvis_nit_check_digit(nit text) RETURNS text
      LANGUAGE plpgsql IMMUTABLE AS $$
      DECLARE weights integer[] := ARRAY[3,7,13,17,19,23,29,37,41,43,47,53,59,67,71];
        total integer := 0; remainder integer; i integer;
      BEGIN
        IF nit IS NULL OR nit !~ '^[0-9]{1,15}$' THEN RETURN NULL; END IF;
        FOR i IN 1..length(nit) LOOP
          total := total + substring(nit FROM length(nit)-i+1 FOR 1)::integer * weights[i];
        END LOOP;
        remainder := total % 11;
        RETURN (CASE WHEN remainder < 2 THEN remainder ELSE 11-remainder END)::text;
      END $$`);
    await runner.query(`UPDATE jarvis_terceros SET check_digit=jarvis_nit_check_digit(document_number), updated_at=now()
      WHERE document_type='NIT' AND NULLIF(BTRIM(check_digit),'') IS NULL
        AND jarvis_nit_check_digit(document_number) IS NOT NULL`);
    await runner.query(`CREATE OR REPLACE FUNCTION jarvis_fill_nit_check_digit() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.document_type='NIT' THEN
          IF NULLIF(BTRIM(NEW.check_digit),'') IS NULL THEN
            NEW.check_digit := jarvis_nit_check_digit(NEW.document_number);
          END IF;
          IF NEW.check_digit IS NULL OR NEW.check_digit !~ '^[0-9]$' THEN
            RAISE EXCEPTION 'El tercero con NIT debe tener un digito de verificacion valido.' USING ERRCODE='23514';
          END IF;
        END IF;
        RETURN NEW;
      END $$`);
    await runner.query('DROP TRIGGER IF EXISTS jarvis_tercero_nit_dv ON jarvis_terceros');
    await runner.query(`CREATE TRIGGER jarvis_tercero_nit_dv BEFORE INSERT OR UPDATE ON jarvis_terceros
      FOR EACH ROW EXECUTE FUNCTION jarvis_fill_nit_check_digit()`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TRIGGER IF EXISTS jarvis_tercero_nit_dv ON jarvis_terceros');
    await runner.query('DROP FUNCTION IF EXISTS jarvis_fill_nit_check_digit()');
    await runner.query('DROP FUNCTION IF EXISTS jarvis_nit_check_digit(text)');
  }
}
