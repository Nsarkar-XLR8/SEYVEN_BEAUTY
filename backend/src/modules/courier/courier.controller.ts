import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SteadfastService } from './services/steadfast.service';
import { BookSteadfastConsignmentDto } from './dto/book-steadfast-consignment.dto';
import { SteadfastWebhookDto } from './dto/steadfast-webhook.dto';
import { SteadfastWebhookGuard } from './guards/steadfast-webhook.guard';
import { PathaoService } from './services/pathao.service';
import { BookPathaoConsignmentDto } from './dto/book-pathao-consignment.dto';
import { PathaoWebhookDto } from './dto/pathao-webhook.dto';
import { PathaoWebhookGuard } from './guards/pathao-webhook.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser, AuthUser } from '../auth/decorators/current-user.decorator';
import { UserRole } from '@prisma/client';
import { CourierRoutingService } from './services/courier-routing.service';
import { SmartDispatchDto } from './dto/smart-dispatch.dto';
import { LogisticsService } from './services/logistics.service';

@ApiTags('Courier Logistics & Inbound Webhooks (Steadfast & Pathao)')
@Controller()
export class CourierController {
  constructor(
    private readonly steadfastService: SteadfastService,
    private readonly pathaoService: PathaoService,
    private readonly courierRoutingService: CourierRoutingService,
    private readonly logisticsService: LogisticsService,
  ) {}

  // ==========================================
  // STEADFAST COURIER ENDPOINTS (PHASE 19)
  // ==========================================

  @Post('courier/steadfast/book')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.FULFILLMENT_OPERATOR, UserRole.SUPPORT_AGENT)
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Book order consignment with Steadfast Courier',
    description:
      'Creates a physical shipment consignment with Steadfast Courier API (/create_order). Strictly passes order COD balance to cod_amount (৳0 for prepaid orders). Transitions order to BOOKED status and logs immutable audit trail.',
  })
  @ApiResponse({ status: 200, description: 'Consignment successfully booked with Steadfast' })
  @ApiResponse({ status: 400, description: 'Order not eligible for booking or already terminal' })
  @ApiResponse({ status: 404, description: 'Order not found' })
  async bookSteadfastConsignment(
    @Body() dto: BookSteadfastConsignmentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.steadfastService.bookConsignment(dto, user?.userId);
  }

  @Post('webhooks/courier/steadfast')
  @UseGuards(SteadfastWebhookGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Inbound Steadfast Courier webhook listener (Delivery Status Sync)',
    description:
      'Receives and verifies real-time parcel delivery status updates from Steadfast. Validates HMAC signature, checks 7-day sliding window idempotency, and monotonically advances order status (SHIPPED, DELIVERED, RETURNED).',
  })
  @ApiResponse({ status: 200, description: 'Webhook ingested and state synchronized successfully' })
  @ApiResponse({ status: 401, description: 'Invalid or missing Steadfast webhook signature' })
  async handleSteadfastWebhook(@Body() dto: SteadfastWebhookDto) {
    return this.steadfastService.handleInboundWebhook(dto);
  }

  @Get('courier/steadfast/tracking/:consignmentId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.FULFILLMENT_OPERATOR,
    UserRole.SUPPORT_AGENT,
    UserRole.FINANCE_OFFICER,
  )
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Query live Steadfast consignment delivery status',
    description: 'Fetches real-time dispatch tracking, status, and milestone by consignment ID from Steadfast API.',
  })
  @ApiParam({ name: 'consignmentId', description: 'Steadfast Consignment ID', example: '9876543' })
  @ApiResponse({ status: 200, description: 'Tracking status returned successfully' })
  async getSteadfastTrackingStatus(@Param('consignmentId') consignmentId: string) {
    return this.steadfastService.getTrackingStatus(consignmentId);
  }

  @Get('courier/steadfast/balance')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.FULFILLMENT_OPERATOR, UserRole.FINANCE_OFFICER)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Query live Steadfast merchant COD wallet balance',
    description: 'Fetches current withdrawable COD earnings ready for settlement.',
  })
  @ApiResponse({ status: 200, description: 'Steadfast balance fetched successfully' })
  async getSteadfastBalance() {
    return this.steadfastService.getBalance();
  }

  @Get('courier/steadfast/fraud-check/:phone')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.FULFILLMENT_OPERATOR, UserRole.SUPPORT_AGENT)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Screen customer delivery risk and return history',
    description: 'Queries Steadfast fraud API to fetch delivery ratio, cancellation ratio, and dispute reports.',
  })
  @ApiParam({ name: 'phone', description: 'Customer phone number (e.g. 01712345678)' })
  @ApiResponse({ status: 200, description: 'Customer fraud score returned' })
  async getSteadfastFraudScore(@Param('phone') phone: string) {
    return this.steadfastService.getFraudScore(phone);
  }

  @Post('courier/steadfast/pickup')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.FULFILLMENT_OPERATOR)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Request Steadfast rider pickup at Narayanganj warehouse hub',
    description: 'Dispatches a pickup collection request to Steadfast API.',
  })
  @ApiResponse({ status: 200, description: 'Pickup request created successfully' })
  async createSteadfastPickup(@Body() body: any) {
    return this.steadfastService.createPickupRequest(body);
  }

  @Get('courier/steadfast/payments')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.FULFILLMENT_OPERATOR, UserRole.FINANCE_OFFICER)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Get Steadfast payout settlement history',
    description: 'Fetches recent payment transactions settled to bKash or Bank.',
  })
  @ApiResponse({ status: 200, description: 'Payment records returned successfully' })
  async getSteadfastPayments() {
    return this.steadfastService.getPayments();
  }

  @Get('courier/steadfast/ping')
  @ApiOperation({ summary: 'Health check ping for Steadfast API' })
  async pingSteadfast() {
    return this.steadfastService.ping();
  }

  @Get('admin/courier/steadfast/dlq')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.FULFILLMENT_OPERATOR)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Inspect failed Steadfast courier dispatch Dead-Letter Queue (DLQ)',
    description: 'Lists Steadfast booking payloads that exhausted exponential retry attempts for staff remediation.',
  })
  @ApiQuery({ name: 'limit', required: false, description: 'Max DLQ entries to return (default: 50)' })
  @ApiResponse({ status: 200, description: 'Dead-letter queue entries returned' })
  async getSteadfastDlqEntries(@Query('limit') limit?: number) {
    return this.steadfastService.getDlqEntries(limit ? Number(limit) : 50);
  }

  // ==========================================
  // PATHAO COURIER ENDPOINTS (PHASE 22)
  // ==========================================

  @Post('courier/pathao/book')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.FULFILLMENT_OPERATOR, UserRole.SUPPORT_AGENT)
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Book order consignment with Pathao Courier',
    description:
      'Creates a physical shipment consignment with Pathao Aladdin API. Strictly passes order COD balance to amount_to_collect (৳0 for prepaid orders). Transitions order to BOOKED status and logs immutable audit trail.',
  })
  @ApiResponse({ status: 200, description: 'Consignment successfully booked with Pathao' })
  @ApiResponse({ status: 400, description: 'Order not eligible for booking or already terminal' })
  @ApiResponse({ status: 404, description: 'Order not found' })
  async bookConsignment(
    @Body() dto: BookPathaoConsignmentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.pathaoService.bookConsignment(dto, user?.userId);
  }

  @Post('webhooks/courier/pathao')
  @UseGuards(PathaoWebhookGuard)
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Inbound Pathao Courier webhook listener (Delivery Status Sync)',
    description:
      'Receives and verifies real-time parcel delivery status updates from Pathao. Handles integration challenge (HTTP 202) and monotonically advances order status (SHIPPED, DELIVERED, RETURNED).',
  })
  @ApiResponse({ status: 202, description: 'Webhook ingested and state synchronized successfully' })
  async handlePathaoWebhook(
    @Body() dto: any,
    @Res({ passthrough: true }) res: Response,
  ) {
    const secret = process.env.PATHAO_WEBHOOK_SECRET;
    if (secret) {
      res.setHeader('X-Pathao-Merchant-Webhook-Integration-Secret', secret);
    }
    res.status(HttpStatus.ACCEPTED);

    if (dto?.event === 'webhook_integration') {
      return { success: true, message: 'Webhook integration verified' };
    }
    return this.pathaoService.handleInboundWebhook(dto as PathaoWebhookDto);
  }

  @Get('courier/pathao/stores')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.FULFILLMENT_OPERATOR, UserRole.SUPPORT_AGENT)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Get registered merchant stores from Pathao' })
  @ApiResponse({ status: 200, description: 'Pathao stores fetched successfully' })
  async getPathaoStores() {
    return this.pathaoService.getMerchantStores();
  }

  @Get('courier/pathao/health')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.FULFILLMENT_OPERATOR,
    UserRole.SUPPORT_AGENT,
    UserRole.FINANCE_OFFICER,
  )
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Check live Pathao API connectivity' })
  @ApiResponse({ status: 200, description: 'Pathao connectivity status returned' })
  async getPathaoHealth() {
    return this.pathaoService.checkHealth();
  }

  @Post('courier/pathao/sync')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.FULFILLMENT_OPERATOR,
    UserRole.SUPPORT_AGENT,
    UserRole.FINANCE_OFFICER,
  )
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bulk sync active Pathao consignments and COD settlement status' })
  @ApiResponse({ status: 200, description: 'Active Pathao consignments synchronized' })
  async syncPathaoConsignments(@Query('limit') limit?: number) {
    return this.pathaoService.syncActiveConsignments(limit ? Number(limit) : 50);
  }

  @Get('courier/pathao/tracking/:consignmentId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.FULFILLMENT_OPERATOR,
    UserRole.SUPPORT_AGENT,
    UserRole.FINANCE_OFFICER,
  )
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Query live Pathao consignment delivery status',
    description: 'Fetches real-time rider tracking, delivery milestone, and dispatch status by consignment ID.',
  })
  @ApiParam({ name: 'consignmentId', description: 'Pathao Consignment ID', example: 'DB1029384' })
  @ApiResponse({ status: 200, description: 'Tracking status returned successfully' })
  async getTrackingStatus(@Param('consignmentId') consignmentId: string) {
    return this.pathaoService.getTrackingStatus(consignmentId);
  }

  @Get('admin/courier/pathao/dlq')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.FULFILLMENT_OPERATOR)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Inspect failed courier dispatch Dead-Letter Queue (DLQ)',
    description: 'Lists courier booking payloads that exhausted exponential retry attempts for staff remediation.',
  })
  @ApiQuery({ name: 'limit', required: false, description: 'Max DLQ entries to return (default: 50)' })
  @ApiResponse({ status: 200, description: 'Dead-letter queue entries returned' })
  async getDlqEntries(@Query('limit') limit?: number) {
    return this.pathaoService.getDlqEntries(limit ? Number(limit) : 50);
  }

  // ==========================================
  // DYNAMIC MULTI-COURIER ROUTER (PATHAO 1ST, STEADFAST BACKUP)
  // ==========================================

  @Post('courier/dispatch')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.FULFILLMENT_OPERATOR, UserRole.SUPPORT_AGENT)
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Smart Order Dispatch: Pathao as first choice with Steadfast automated backup',
    description:
      'Dynamically routes order dispatch. Attempts booking with Pathao first. If Pathao fails (API outage, unserviceable zone), automatically fails over to Steadfast and logs audit trail.',
  })
  @ApiResponse({ status: 200, description: 'Order successfully dispatched through optimal courier' })
  @ApiResponse({ status: 400, description: 'Dispatch failed across all configured courier partners' })
  @ApiResponse({ status: 404, description: 'Order not found' })
  async smartDispatch(
    @Body() dto: SmartDispatchDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.courierRoutingService.dispatchOrder(dto, user?.userId);
  }

  @Get('courier/routing/policy')
  @ApiOperation({
    summary: 'Get multi-courier routing policy hierarchy',
    description: 'Returns carrier hierarchy: Pathao as primary choice and Steadfast as failover backup.',
  })
  @ApiResponse({ status: 200, description: 'Active routing policy configuration' })
  getRoutingPolicy() {
    return this.courierRoutingService.getRoutingPolicy();
  }

  // ==========================================
  // DYNAMIC LOGISTICS & DISTRICTS (PHASE 2)
  // ==========================================

  @Get('courier/logistics/districts')
  @ApiOperation({
    summary: 'Get all 64 official Bangladesh districts with live dynamic delivery fees',
    description: 'Returns all 64 official districts with Bengali/English names and delivery fees calculated live from Platform Settings.',
  })
  async getDistricts() {
    const districts = await this.logisticsService.getAllDistricts();
    return {
      success: true,
      data: districts,
    };
  }

  @Get('courier/logistics/zones')
  @ApiOperation({
    summary: 'Get official zones/upazilas for a district or city ID',
    description: 'Returns zones/upazilas from Pathao official Aladdin API, cached in Redis.',
  })
  @ApiQuery({ name: 'districtId', required: false, description: 'District ID or Name (e.g. manikganj)' })
  @ApiQuery({ name: 'cityId', required: false, description: 'Pathao City ID (e.g. 50)' })
  async getZones(
    @Query('districtId') districtId?: string,
    @Query('cityId') cityId?: string,
  ) {
    const target = cityId ? Number(cityId) : (districtId || 'dhaka-city');
    const zones = await this.logisticsService.getZonesForDistrict(target);
    return {
      success: true,
      data: zones,
    };
  }

  @Post('courier/logistics/resolve-address')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Context-aware dynamic address resolver',
    description: 'Extracts authentic district, zone, Pathao City ID, and dynamic fee from raw text with false-positive landmark elimination.',
  })
  async resolveAddress(@Body() body: { address: string }) {
    const resolved = this.logisticsService.resolveAddress(body?.address || '');
    return {
      success: true,
      data: resolved,
    };
  }
}
