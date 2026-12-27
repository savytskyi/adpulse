import {
  databaseTargetsMatch,
  describeDatabaseTarget,
  resolveTestDatabaseConfig,
} from './testDatabaseSafety';

describe('testDatabaseSafety', () => {
  it('blocks database cleanup when TEST_DATABASE_URL is missing', () => {
    const config = resolveTestDatabaseConfig({}, []);

    expect(config.shouldUseDatabase).toBe(false);
    expect(config.shouldPrepareSchema).toBe(false);
    expect(config.databaseUrl).toBeNull();
    expect(config.runtimeDatabaseUrl).toContain('test_database_blocked');
    expect(config.schemaName).toBeNull();
    expect(config.workerId).toBeNull();
    expect(config.warnings).toEqual([
      '[tests] TEST_DATABASE_URL is not set. Refusing to use DATABASE_URL during tests; database-backed tests will fail until a dedicated test database is configured.'
    ]);
  });

  it('rejects a test database that matches the main DATABASE_URL target', () => {
    expect(() => {
      resolveTestDatabaseConfig(
        {
          TEST_DATABASE_URL: 'postgresql://test-user@localhost:5432/adpulse',
          DATABASE_URL: 'postgresql://dev-user@localhost:5432/adpulse?schema=public',
        },
        [
          {
            source: 'DATABASE_URL',
            url: 'postgresql://dev-user@localhost:5432/adpulse?schema=public',
          },
        ]
      );
    }).toThrow('Unsafe database configuration');
  });

  it('allows a dedicated test database and points runtime DATABASE_URL at it', () => {
    const config = resolveTestDatabaseConfig(
      {
        TEST_DATABASE_URL: 'postgresql://test-user@localhost:5432/adpulse_test',
        JEST_WORKER_ID: '1',
      },
      [
        {
          source: '.env',
          url: 'postgresql://dev-user@localhost:5432/adpulse',
        },
      ]
    );

    expect(config.shouldUseDatabase).toBe(true);
    expect(config.shouldPrepareSchema).toBe(false);
    expect(config.databaseUrl).toBe('postgresql://test-user@localhost:5432/adpulse_test');
    expect(config.runtimeDatabaseUrl).toBe('postgresql://test-user@localhost:5432/adpulse_test');
    expect(config.schemaName).toBe('public');
    expect(config.workerId).toBe('1');
    expect(config.warnings).toEqual([
      '[tests] Using dedicated test database localhost:5432/adpulse_test from TEST_DATABASE_URL.',
    ]);
  });

  it('uses a preconfigured worker database URL when present', () => {
    const config = resolveTestDatabaseConfig(
      {
        TEST_DATABASE_URL: 'postgresql://test-user@localhost:5432/adpulse_test?schema=base_test',
        TEST_DATABASE_URL_2: 'postgresql://test-user@localhost:5432/adpulse_test_2',
        JEST_WORKER_ID: '2',
      },
      []
    );

    expect(config.shouldUseDatabase).toBe(true);
    expect(config.shouldPrepareSchema).toBe(false);
    expect(config.databaseUrl).toBe('postgresql://test-user@localhost:5432/adpulse_test_2');
    expect(config.runtimeDatabaseUrl).toBe('postgresql://test-user@localhost:5432/adpulse_test_2');
    expect(config.schemaName).toBe('public');
    expect(config.workerId).toBe('2');
    expect(config.warnings).toEqual([
      '[tests] Using dedicated test database localhost:5432/adpulse_test_2 from TEST_DATABASE_URL_2.',
    ]);
  });

  it('rejects a missing worker database URL when worker databases are configured', () => {
    expect(() => {
      resolveTestDatabaseConfig(
        {
          TEST_DATABASE_URL: 'postgresql://test-user@localhost:5432/adpulse_test',
          TEST_DATABASE_URL_1: 'postgresql://test-user@localhost:5432/adpulse_test_1',
          JEST_WORKER_ID: '2',
        },
        []
      );
    }).toThrow('TEST_DATABASE_URL_2 is required');
  });

  it('rejects worker database URLs that share the same database target', () => {
    expect(() => {
      resolveTestDatabaseConfig(
        {
          TEST_DATABASE_URL: 'postgresql://test-user@localhost:5432/adpulse_test',
          TEST_DATABASE_URL_1: 'postgresql://test-user@localhost:5432/adpulse_test_1',
          TEST_DATABASE_URL_2: 'postgresql://other-user@localhost:5432/adpulse_test_1?schema=public',
          JEST_WORKER_ID: '1',
        },
        []
      );
    }).toThrow('Unsafe database configuration');
  });

  it('warns when the configured test database name does not look disposable', () => {
    const config = resolveTestDatabaseConfig(
      {
        TEST_DATABASE_URL: 'postgresql://test-user@localhost:5432/adpulse_sandbox',
      },
      []
    );

    expect(config.warnings).toEqual([
      '[tests] Using dedicated test database localhost:5432/adpulse_sandbox from TEST_DATABASE_URL.',
      '[tests] TEST_DATABASE_URL points at localhost:5432/adpulse_sandbox but the database name does not look like a disposable test database. Double-check it before running destructive test cleanup.',
    ]);
  });

  it('compares database targets by host, port, and database name', () => {
    expect(
      databaseTargetsMatch(
        'postgresql://writer@localhost/adpulse',
        'postgresql://reader@localhost:5432/adpulse?schema=public'
      )
    ).toBe(true);

    expect(
      databaseTargetsMatch(
        'postgresql://writer@localhost:5432/adpulse_test',
        'postgresql://reader@localhost:5432/adpulse'
      )
    ).toBe(false);
  });

  it('redacts credentials when describing a database target', () => {
    expect(
      describeDatabaseTarget('postgresql://user:secret@db.example.com:5432/adpulse_test')
    ).toBe('db.example.com:5432/adpulse_test');
  });
});
