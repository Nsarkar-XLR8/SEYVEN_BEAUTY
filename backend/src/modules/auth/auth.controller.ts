import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import {
  ChangePasswordDto,
  CreateAddressDto,
  ForgotPasswordDto,
  LoginDto,
  RefreshTokenDto,
  RegisterDto,
  ResetPasswordDto,
  SendOtpDto,
  UpdateAddressDto,
  UpdateProfileDto,
  VerifyOtpDto,
} from './dto/otp.dto';
import { JwtAuthGuard, AuthenticatedRequest } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { Roles } from './decorators/roles.decorator';
import { CurrentUser } from './decorators/current-user.decorator';
import { Request } from 'express';


@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @ApiOperation({ summary: 'Register customer with Name, Phone, Email, Password' })
  @ApiResponse({ status: 201, description: 'Account created and tokens issued successfully' })
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Post('login')
  @ApiOperation({ summary: 'Login customer with Phone or Email and Password' })
  @ApiResponse({ status: 200, description: 'Logged in successfully' })
  login(@Body() dto: LoginDto) {
    return this.authService.loginWithPassword(dto);
  }

  @Post('forgot-password')
  @ApiOperation({ summary: 'Send 6-digit password reset verification code to customer email via Resend' })
  @ApiResponse({ status: 200, description: 'Reset code dispatched successfully' })
  forgotPassword(@Body() dto: ForgotPasswordDto, @Req() req: Request) {
    const ip = req.ip || req.socket.remoteAddress || '127.0.0.1';
    return this.authService.forgotPassword(dto.email, ip);
  }

  @Post('reset-password')
  @ApiOperation({ summary: 'Verify 6-digit code and reset customer password with auto-login' })
  @ApiResponse({ status: 200, description: 'Password reset successfully, auth tokens issued' })
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @Post('otp/send')
  @ApiOperation({ summary: 'Send OTP for passwordless authentication' })
  @ApiResponse({ status: 201, description: 'OTP dispatched successfully via SMS/Mock' })
  @ApiResponse({ status: 400, description: 'Invalid phone format or rate limited' })
  sendOtp(@Body() dto: SendOtpDto, @Req() req: Request) {
    const ip = req.ip || req.socket.remoteAddress || '127.0.0.1';
    return this.authService.sendOtp(dto.phone, ip);
  }

  @Post('otp/verify')
  @ApiOperation({ summary: 'Verify OTP code and issue JWT keypair' })
  @ApiResponse({ status: 201, description: 'Tokens issued successfully with user profile' })
  @ApiResponse({ status: 400, description: 'Invalid or expired OTP code' })
  verifyOtp(@Body() dto: VerifyOtpDto) {
    return this.authService.verifyOtpAndLogin(dto.phone, dto.code);
  }

  @Post('refresh')
  @ApiOperation({ summary: 'Rotate refresh token and issue new access token' })
  @ApiResponse({ status: 201, description: 'New token pair generated' })
  @ApiResponse({ status: 401, description: 'Invalid or revoked refresh token' })
  refreshToken(@Body() dto: RefreshTokenDto) {
    return this.authService.refreshTokens(dto.refreshToken);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Logout client and revoke session tokens' })
  @ApiResponse({ status: 200, description: 'Logged out successfully' })
  async logout(@Req() req: Request, @Body() body?: { refreshToken?: string }) {
    let jti: string | undefined;
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      const payload = await this.authService.verifyAccessTokenSilently(token);
      jti = payload?.jti;
    }
    return this.authService.logout(jti, body?.refreshToken);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Fetch authenticated user profile and roles' })
  @ApiResponse({ status: 200, description: 'Current user profile details' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  getProfile(@CurrentUser() user: { userId: string }) {
    return this.authService.getProfile(user.userId);
  }

  @Patch('profile')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Update customer profile (name, email)' })
  updateProfile(@CurrentUser() user: { userId: string }, @Body() dto: UpdateProfileDto) {
    return this.authService.updateProfile(user.userId, dto);
  }

  @Post('change-password')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Change authenticated customer password' })
  changePassword(@CurrentUser() user: { userId: string }, @Body() dto: ChangePasswordDto) {
    return this.authService.changePassword(user.userId, dto);
  }

  @Get('addresses')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'List saved delivery addresses' })
  listAddresses(@CurrentUser() user: { userId: string }) {
    return this.authService.listAddresses(user.userId);
  }

  @Post('addresses')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Create a saved delivery address' })
  createAddress(@CurrentUser() user: { userId: string }, @Body() dto: CreateAddressDto) {
    return this.authService.createAddress(user.userId, dto);
  }

  @Patch('addresses/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Update a saved delivery address' })
  updateAddress(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() dto: UpdateAddressDto,
  ) {
    return this.authService.updateAddress(user.userId, id, dto);
  }

  @Patch('addresses/:id/default')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Mark an address as default' })
  setDefaultAddress(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.authService.setDefaultAddress(user.userId, id);
  }

  @Delete('addresses/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Delete a saved delivery address' })
  deleteAddress(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.authService.deleteAddress(user.userId, id);
  }
}



