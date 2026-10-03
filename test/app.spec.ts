import { Test } from '@nestjs/testing';

describe('AppModule', () => {
  beforeAll(() => {
    process.env.DATABASE_URL =
      'postgresql://ordra:ordra_dev_password@localhost:5432/ordra_dev?schema=public';
  });

  it('compiles', async () => {
    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    expect(moduleRef).toBeDefined();
  });
});
