import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ConfigService } from '@nestjs/config';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const configService = app.get(ConfigService);

  const globalPrefix = configService.get<string>('BFF_GLOBAL_PREFIX') || 'basic-api';
  app.setGlobalPrefix(globalPrefix);

  const corsOrigins = (configService.get<string[]>('CORS_ORIGIN') || []).filter(Boolean);
  const corsCredentials = !!configService.get<boolean>('CORS_CREDENTIALS');
  app.enableCors(
    corsOrigins.length
      ? { origin: corsOrigins, credentials: corsCredentials }
      : { origin: true, credentials: corsCredentials },
  );

  const port = configService.get<number>('PORT') ?? 3000;
  await app.listen(port);
}
bootstrap();
