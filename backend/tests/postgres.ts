import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

export function createTestPostgres() {
  const name = 'argivit_test_' + randomBytes(8).toString('hex');
  const connection = {
    DB_CONNECTION: 'pgsql',
    DB_URL: '',
    DATABASE_URL: '',
    DATABASE_URL_UNPOOLED: '',
    DB_PGSQL_HOST: process.env.ARGIVIT_TEST_PG_HOST ?? '127.0.0.1',
    DB_PGSQL_PORT: process.env.ARGIVIT_TEST_PG_PORT ?? '5432',
    DB_PGSQL_USERNAME: process.env.ARGIVIT_TEST_PG_USER ?? 'argivit_test',
    DB_PGSQL_PASSWORD: process.env.ARGIVIT_TEST_PG_PASSWORD ?? 'argivit_test',
    DB_PGSQL_DATABASE: name,
    DB_SSLMODE: 'disable',
  };

  function execute(database: string, sql: string, bindings: Array<string | number> = []) {
    const result = spawnSync('php', ['-r', String.raw`
      $input = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);
      $db = new PDO(
          'pgsql:host='.getenv('DB_PGSQL_HOST').';port='.getenv('DB_PGSQL_PORT').';dbname='.getenv('DB_PGSQL_DATABASE').';sslmode=disable',
          getenv('DB_PGSQL_USERNAME'),
          getenv('DB_PGSQL_PASSWORD')
      );
      $db->exec('SET search_path TO argivit, public');
      $query = $db->prepare($input['sql']);
      $query->execute($input['bindings']);
      echo json_encode($query->columnCount() > 0 ? $query->fetchAll(PDO::FETCH_ASSOC) : [], JSON_THROW_ON_ERROR);
    `], {
      env: { ...process.env, ...connection, DB_PGSQL_DATABASE: database },
      input: JSON.stringify({ sql, bindings }), encoding: 'utf8', windowsHide: true,
    });
    assert.equal(result.status, 0, result.error?.message || result.stderr || result.stdout);
    return JSON.parse(result.stdout) as Array<Record<string, string | number | null>>;
  }

  execute('postgres', 'CREATE DATABASE ' + name);
  return {
    env: connection,
    query: (sql: string, ...bindings: Array<string | number>) => execute(name, sql, bindings),
    close: () => { execute('postgres', 'DROP DATABASE ' + name); },
  };
}
