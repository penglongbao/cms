import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { AppService } from './app.service';
import * as fs from 'node:fs';
import * as path from 'node:path';

type ProbeResult = {
  name: string;
  ok: boolean;
  url: string;
  required?: boolean;
  status?: number;
  dataSnippet?: unknown;
  errorCode?: string;
  message?: string;
  hint?: string;
};

@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    private readonly configService: ConfigService,
  ) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('health')
  health() {
    return { ok: true };
  }

  private getUpstreamTimeoutMs() {
    return this.configService.get<number>('UPSTREAM_TIMEOUT_MS') ?? 5000;
  }

  private getStrapiArticlesUrl() {
    const baseUrl = this.configService.get<string>('STRAPI_BASE_URL') || 'http://localhost:1337';
    const path = this.configService.get<string>('STRAPI_ARTICLES_PATH') || '/api/articles';
    return new URL(path, baseUrl).toString();
  }

  private summarizeData(data: unknown) {
    if (data == null) return data;

    if (typeof data === 'string') {
      const trimmed = data.trim();
      return trimmed.length > 2000 ? `${trimmed.slice(0, 2000)}...` : trimmed;
    }

    try {
      const json = JSON.stringify(data);
      if (json.length <= 2000) return data;
      // Avoid returning massive payloads; keep the keys and an excerpt.
      return { _truncated: true, keys: Object.keys(data as any).slice(0, 50) };
    } catch {
      return { _unserializable: true };
    }
  }

  private hintFromStatus(name: string, status: number) {
    if (status === 404) {
      if (name === 'strapi:api-root') {
        return 'Strapi does not expose /api root by default; 404 is normal.';
      }
      if (name === 'strapi:articles') {
        return 'Strapi route not found. Check STRAPI_ARTICLES_PATH matches your collection type (e.g. /api/{pluralName}).';
      }
      return 'Route not found. If Strapi is up, check the URL path.';
    }
    if (status === 401 || status === 403) {
      return 'Permission denied. Enable Public role permission in Strapi or provide auth if required.';
    }
    if (status >= 500) {
      return 'Upstream error. Check Strapi logs.';
    }
    return undefined;
  }

  private async probeGet(
    name: string,
    url: string,
    options?: { required?: boolean; okStatuses?: number[] },
  ): Promise<ProbeResult> {
    try {
      const response = await axios.get(url, {
        timeout: this.getUpstreamTimeoutMs(),
        validateStatus: () => true,
      });

      const okByStatus = options?.okStatuses?.includes(response.status) ?? false;
      const ok = okByStatus || (response.status >= 200 && response.status < 300);
      return {
        name,
        ok,
        url,
        required: options?.required,
        status: response.status,
        dataSnippet: this.summarizeData(response.data),
        hint: ok ? undefined : this.hintFromStatus(name, response.status),
      };
    } catch (error: any) {
      return {
        name,
        ok: false,
        url,
        required: options?.required,
        errorCode: error?.code,
        message: error?.message || 'unknown error',
        hint:
          error?.code === 'ECONNREFUSED'
            ? 'Connection refused. Is Strapi running on STRAPI_BASE_URL?'
            : error?.code === 'ETIMEDOUT'
              ? 'Timeout. Check STRAPI_BASE_URL reachability and UPSTREAM_TIMEOUT_MS.'
              : error?.code === 'ENOTFOUND'
                ? 'Host not found. Check STRAPI_BASE_URL hostname.'
                : undefined,
      };
    }
  }

  private getLocalStrapiCandidates() {
    const configuredPath = this.configService.get<string>('STRAPI_PROJECT_PATH');
    const defaultPath = path.resolve(process.cwd(), '..', 'my-strapi-backend');
    const projectRoot = configuredPath ? path.resolve(process.cwd(), configuredPath) : defaultPath;
    const apiRoot = path.join(projectRoot, 'src', 'api');

    if (!fs.existsSync(apiRoot)) {
      return { projectRoot, candidates: [] as string[] };
    }

    const candidates = new Set<string>();
    for (const apiName of fs.readdirSync(apiRoot)) {
      const contentTypesDir = path.join(apiRoot, apiName, 'content-types');
      if (!fs.existsSync(contentTypesDir) || !fs.statSync(contentTypesDir).isDirectory()) continue;

      for (const ctName of fs.readdirSync(contentTypesDir)) {
        const schemaPath = path.join(contentTypesDir, ctName, 'schema.json');
        if (!fs.existsSync(schemaPath)) continue;

        try {
          const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
          const pluralName = schema?.info?.pluralName;
          if (typeof pluralName === 'string' && pluralName.trim()) {
            candidates.add(`/api/${pluralName.trim()}`);
          }
        } catch {
          // Ignore malformed schema.json; self-test should still work.
        }
      }
    }

    return { projectRoot, candidates: Array.from(candidates).sort() };
  }

  /**
   * Self-test endpoint: returns a small diagnostics bundle for upstream connectivity.
   * Final URL prefix: /{BFF_GLOBAL_PREFIX}/self-test
   */
  @Get('self-test')
  async selfTest() {
    const baseUrl = this.configService.get<string>('STRAPI_BASE_URL') || 'http://localhost:1337';
    const articlesPath = this.configService.get<string>('STRAPI_ARTICLES_PATH') || '/api/articles';

    const urls = {
      admin: new URL('/admin', baseUrl).toString(),
      adminInit: new URL('/admin/init', baseUrl).toString(),
      apiRoot: new URL('/api', baseUrl).toString(),
      articles: new URL(articlesPath, baseUrl).toString(),
    };

    const checks = await Promise.all([
      this.probeGet('strapi:admin-init', urls.adminInit, { required: true }),
      this.probeGet('strapi:admin', urls.admin, { required: false }),
      this.probeGet('strapi:api-root', urls.apiRoot, { required: false, okStatuses: [404] }),
      this.probeGet('strapi:articles', urls.articles, { required: false }),
    ]);

    const requiredChecks = checks.filter((c) => c.required);
    const ok = requiredChecks.every((c) => c.ok);

    const { projectRoot, candidates } = this.getLocalStrapiCandidates();
    const articlesCheck = checks.find((c) => c.name === 'strapi:articles');
    if (articlesCheck && !articlesCheck.ok && articlesCheck.status === 404) {
      if (candidates.length) {
        articlesCheck.hint = `STRAPI_ARTICLES_PATH not found. Candidates from local Strapi schemas: ${candidates.slice(0, 10).join(
          ', ',
        )}${candidates.length > 10 ? ', ...' : ''}`;
      } else {
        articlesCheck.hint =
          'STRAPI_ARTICLES_PATH not found. No content-types found under src/api in the local Strapi project; create a collection type in Strapi Admin first.';
      }
    }

    const warnings = checks
      .filter((c) => c.required === false && !c.ok)
      .map((c) => ({ name: c.name, url: c.url, status: c.status, hint: c.hint }));
    return {
      ok,
      ts: new Date().toISOString(),
      config: {
        STRAPI_BASE_URL: baseUrl,
        STRAPI_ARTICLES_PATH: articlesPath,
        UPSTREAM_TIMEOUT_MS: this.getUpstreamTimeoutMs(),
        STRAPI_PROJECT_PATH: this.configService.get<string>('STRAPI_PROJECT_PATH') ?? '(default ../my-strapi-backend)',
      },
      localStrapi: { projectRoot, candidates: candidates.slice(0, 20) },
      warnings,
      checks,
    };
  }

  // Backward-compatible alias: /{BFF_GLOBAL_PREFIX}/test
  @Get('test')
  async testConnection() {
    return this.selfTest();
  }
}
