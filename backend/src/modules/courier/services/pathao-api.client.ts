import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../../../common/redis/redis.service';
import {
  PathaoCreateOrderPayload,
  PathaoCreateOrderResponse,
  PathaoOrderInfoResponse,
  PathaoTokenResponse,
  PathaoTrackingResponse,
} from '../interfaces/pathao.interface';

const REDIS_ACCESS_TOKEN_KEY = 'cache:pathao:access_token';
const REDIS_REFRESH_TOKEN_KEY = 'cache:pathao:refresh_token';

@Injectable()
export class PathaoApiClient {
  private readonly logger = new Logger(PathaoApiClient.name);
  private readonly baseUrl: string;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly username: string;
  private readonly password: string;
  private cachedToken: string | null = null;
  private tokenExpiresAt: number = 0;

  constructor(
    private readonly configService: ConfigService,
    private readonly redisService: RedisService,
  ) {
    this.baseUrl =
      this.configService.get<string>('PATHAO_BASE_URL') ||
      'https://api-hermes.pathao.com';
    this.clientId = this.configService.get<string>('PATHAO_CLIENT_ID') || '';
    this.clientSecret = this.configService.get<string>('PATHAO_CLIENT_SECRET') || '';
    this.username = this.configService.get<string>('PATHAO_USERNAME') || '';
    this.password = this.configService.get<string>('PATHAO_PASSWORD') || '';
  }

  private isMockMode(): boolean {
    const nodeEnv = this.configService.get<string>('NODE_ENV', 'development');
    const missingOrMockCreds = !this.clientId || this.clientId.startsWith('mock_');

    if (nodeEnv === 'production' && missingOrMockCreds) {
      throw new Error(
        'Pathao API credentials (PATHAO_CLIENT_ID) are missing or mock in production. Refusing to create mock consignments.',
      );
    }

    return nodeEnv === 'test' || missingOrMockCreds;
  }

  private async persistTokens(data: PathaoTokenResponse): Promise<string> {
    const now = Date.now();
    const ttlSeconds = Math.max(60, (data.expires_in || 3600) - 120);
    this.cachedToken = data.access_token;
    this.tokenExpiresAt = now + ttlSeconds * 1000;

    await this.redisService.set(REDIS_ACCESS_TOKEN_KEY, data.access_token, ttlSeconds);
    if (data.refresh_token) {
      // Refresh tokens typically outlive access tokens; keep for up to 30 days
      await this.redisService.set(REDIS_REFRESH_TOKEN_KEY, data.refresh_token, 2592000);
    }

    return data.access_token;
  }

  private async invalidateTokenCache(): Promise<void> {
    this.cachedToken = null;
    this.tokenExpiresAt = 0;
    try {
      await this.redisService.del(REDIS_ACCESS_TOKEN_KEY);
    } catch {
      // Ignore cache delete errors
    }
  }

  private async issueTokenWithRefreshOrPassword(forceRefresh = false): Promise<string> {
    const endpoint = `${this.baseUrl}/aladdin/api/v1/issue-token`;

    if (forceRefresh) {
      const storedRefreshToken = await this.redisService.get(REDIS_REFRESH_TOKEN_KEY);
      if (storedRefreshToken) {
        const refreshController = new AbortController();
        const refreshTimeout = setTimeout(() => refreshController.abort(), 8000);
        try {
          const refreshRes = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              client_id: this.clientId,
              client_secret: this.clientSecret,
              refresh_token: storedRefreshToken,
              grant_type: 'refresh_token',
            }),
            signal: refreshController.signal,
          });
          if (refreshRes.ok) {
            const refreshData = (await refreshRes.json()) as PathaoTokenResponse;
            if (refreshData?.access_token) {
              return this.persistTokens(refreshData);
            }
          }
        } catch (err: any) {
          this.logger.warn(`Pathao refresh_token grant failed, falling back to password grant: ${err?.message}`);
        } finally {
          clearTimeout(refreshTimeout);
        }
      }
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: this.clientId,
          client_secret: this.clientSecret,
          username: this.username,
          password: this.password,
          grant_type: 'password',
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Pathao OAuth token issue failed (HTTP ${response.status}): ${errorText}`);
      }

      const data = (await response.json()) as PathaoTokenResponse;
      return this.persistTokens(data);
    } finally {
      clearTimeout(timeout);
    }
  }

  private async fetchWithAuthRetry(url: string, init: RequestInit = {}): Promise<globalThis.Response> {
    let token = await this.getAccessToken();

    const executeFetch = async (bearerToken: string) => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        return await fetch(url, {
          ...init,
          headers: {
            ...(init.headers || {}),
            Authorization: `Bearer ${bearerToken}`,
          },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }
    };

    let response = await executeFetch(token);
    if (response.status === 401 && !this.isMockMode()) {
      this.logger.warn(`Pathao API returned 401 for ${url}; refreshing token and retrying once.`);
      await this.invalidateTokenCache();
      token = await this.issueTokenWithRefreshOrPassword(true);
      response = await executeFetch(token);
    }

    return response;
  }

  /**
   * Obtain active OAuth2 Bearer Access Token for Pathao Aladdin API
   */
  async getAccessToken(): Promise<string> {
    if (this.isMockMode()) {
      return 'mock_pathao_bearer_token_2026';
    }

    const now = Date.now();
    if (this.cachedToken && this.tokenExpiresAt > now + 60000) {
      return this.cachedToken;
    }

    // Check Redis Token Cache
    const cachedRedis = await this.redisService.get(REDIS_ACCESS_TOKEN_KEY);
    if (cachedRedis) {
      this.cachedToken = cachedRedis;
      this.tokenExpiresAt = now + 3600000;
      return cachedRedis;
    }

    return this.issueTokenWithRefreshOrPassword(false);
  }

  /**
   * Book a physical shipment with Pathao Courier
   */
  async createConsignment(
    payload: PathaoCreateOrderPayload,
  ): Promise<PathaoCreateOrderResponse> {
    if (this.isMockMode()) {
      const mockConsignmentId = `DB${Date.now().toString().slice(-8)}`;
      this.logger.debug(
        `[Mock Pathao API] Created consignment #${mockConsignmentId} for merchant order ${payload.merchant_order_id} (Collect: ৳${payload.amount_to_collect})`,
      );
      return {
        type: 'success',
        message: 'Order created successfully (Pathao Sandbox)',
        data: {
          consignment_id: mockConsignmentId,
          merchant_order_id: payload.merchant_order_id,
          order_status: 'Pending',
          delivery_fee: 60,
        },
      };
    }

    const endpoint = `${this.baseUrl}/aladdin/api/v1/orders`;
    const response = await this.fetchWithAuthRetry(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Pathao order creation failed (HTTP ${response.status}): ${errorText}`);
    }

    return (await response.json()) as PathaoCreateOrderResponse;
  }

  /**
   * Track order delivery status & fees by Pathao Consignment ID (/orders/:id)
   */
  async getTrackingStatus(consignmentId: string): Promise<PathaoTrackingResponse> {
    if (this.isMockMode()) {
      return {
        type: 'success',
        message: 'Order status fetched successfully',
        data: {
          consignment_id: consignmentId,
          merchant_order_id: 'SYV-MOCK-001',
          order_status: 'In_Transit',
          order_status_slug: 'in_transit',
          updated_at: new Date().toISOString(),
        },
      };
    }

    const endpoint = `${this.baseUrl}/aladdin/api/v1/orders/${consignmentId}`;
    const response = await this.fetchWithAuthRetry(endpoint, { method: 'GET' });

    if (!response.ok) {
      throw new Error(`Pathao tracking failed with status ${response.status}`);
    }

    return (await response.json()) as PathaoTrackingResponse;
  }

  /**
   * Fetch live status, COD payment_status, and settlement invoice_id (/orders/:id/info)
   */
  async getOrderInfo(consignmentId: string): Promise<PathaoOrderInfoResponse> {
    if (this.isMockMode()) {
      return {
        type: 'success',
        message: 'Order info fetched successfully',
        code: 200,
        data: {
          consignment_id: consignmentId,
          merchant_order_id: 'SYV-MOCK-001',
          order_status: 'In_Transit',
          order_status_slug: 'in_transit',
          updated_at: new Date().toISOString(),
          payment_status: 'pending',
          invoice_id: null,
        },
      };
    }

    const endpoint = `${this.baseUrl}/aladdin/api/v1/orders/${consignmentId}/info`;
    const response = await this.fetchWithAuthRetry(endpoint, { method: 'GET' });

    if (!response.ok) {
      throw new Error(`Pathao order info failed with status ${response.status}`);
    }

    return (await response.json()) as PathaoOrderInfoResponse;
  }

  /**
   * Fetch registered merchant stores from Pathao
   */
  async getStores(): Promise<any> {
    if (this.isMockMode()) {
      return {
        type: 'success',
        data: { data: [{ store_id: 12345, store_name: 'SEYVEN Mock Store', is_active: 1 }] },
      };
    }

    const endpoint = `${this.baseUrl}/aladdin/api/v1/stores`;
    const response = await this.fetchWithAuthRetry(endpoint, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch Pathao stores (HTTP ${response.status})`);
    }

    return await response.json();
  }

  /**
   * Fetch official Bangladesh city/district list from Pathao Aladdin API
   */
  async getCities(): Promise<any> {
    const isMock =
      !this.clientId ||
      this.clientId.startsWith('mock_') ||
      this.configService.get<string>('NODE_ENV') === 'test';

    if (isMock) {
      return {
        type: 'success',
        data: {
          data: [
            { city_id: 1, city_name: 'Dhaka' },
            { city_id: 50, city_name: 'Manikganj' },
            { city_id: 17, city_name: 'Gazipur' },
            { city_id: 48, city_name: 'Narayanganj' },
            { city_id: 2, city_name: 'Chattogram' },
            { city_id: 61, city_name: 'Sylhet' },
          ],
        },
      };
    }

    const token = await this.getAccessToken();
    const endpoint = `${this.baseUrl}/aladdin/api/v1/countries/1/city-list`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    try {
      const response = await fetch(endpoint, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Failed to fetch Pathao cities (HTTP ${response.status})`);
      }

      return await response.json();
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Fetch official zone/upazila list for a city from Pathao Aladdin API
   */
  async getZones(cityId: number): Promise<any> {
    const isMock =
      !this.clientId ||
      this.clientId.startsWith('mock_') ||
      this.configService.get<string>('NODE_ENV') === 'test';

    if (isMock) {
      return {
        type: 'success',
        data: {
          data: [
            { zone_id: 1, zone_name: 'Dhaka Sadar' },
            { zone_id: 2, zone_name: 'Mirpur' },
            { zone_id: 3, zone_name: 'Uttara' },
            { zone_id: 10, zone_name: 'Manikganj Sadar' },
          ],
        },
      };
    }

    const token = await this.getAccessToken();
    const endpoint = `${this.baseUrl}/aladdin/api/v1/cities/${cityId}/zone-list`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    try {
      const response = await fetch(endpoint, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Failed to fetch Pathao zones for city ${cityId} (HTTP ${response.status})`);
      }

      return await response.json();
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Fetch area list for a zone from Pathao Aladdin API
   */
  async getAreas(zoneId: number): Promise<any> {
    const isMock =
      !this.clientId ||
      this.clientId.startsWith('mock_') ||
      this.configService.get<string>('NODE_ENV') === 'test';

    if (isMock) {
      return {
        type: 'success',
        data: {
          data: [
            { area_id: 1, area_name: 'Central Area' },
          ],
        },
      };
    }

    const token = await this.getAccessToken();
    const endpoint = `${this.baseUrl}/aladdin/api/v1/zones/${zoneId}/area-list`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    try {
      const response = await fetch(endpoint, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Failed to fetch Pathao areas for zone ${zoneId} (HTTP ${response.status})`);
      }

      return await response.json();
    } finally {
      clearTimeout(timeout);
    }
  }
}
