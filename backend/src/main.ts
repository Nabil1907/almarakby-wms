import 'reflect-metadata';
import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { validateEnv } from './config/env';

async function bootstrap(): Promise<void> {
  const env = validateEnv(process.env); // fail fast with a readable message
  process.env.TZ = env.TZ;

  const app = await NestFactory.create(AppModule);
  configureApp(app, env);

  const swagger = new DocumentBuilder()
    .setTitle('Almarakby WMS API')
    .setDescription('واجهة برمجة نظام إدارة مخازن المراكبي')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, swagger));

  await app.listen(env.PORT);
  new Logger('Bootstrap').log(`API on http://localhost:${env.PORT}  ·  docs on /docs`);
}

void bootstrap();
