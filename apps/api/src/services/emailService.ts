import { logger } from '../lib/logger';
import Mailgun from 'mailgun.js';
import formData from 'form-data';
import { randomUUID } from 'crypto';
import type { User } from '../generated/prisma/client';
import { TokenService } from './tokenService';
import prisma from "../lib/database";

export class EmailNotConfiguredError extends Error {
  statusCode = 503;

  constructor() {
    super('Email delivery is not configured');
    this.name = 'EmailNotConfiguredError';
  }
}

/** True when the operator set up Mailgun. Without it no email leaves this server. */
export function isEmailDeliveryConfigured(env: NodeJS.ProcessEnv = process.env) {
  return Boolean(env.MAILGUN_API_KEY && env.MAILGUN_DOMAIN);
}

export class EmailService {
  private mailgun?: ReturnType<Mailgun['client']>;
  private domain: string;

  constructor() {
    const username = process.env.MAILGUN_USERNAME || 'api';
    const apiKey = process.env.MAILGUN_API_KEY ?? '';
    this.domain = process.env.MAILGUN_DOMAIN ?? '';

    if (!apiKey || !this.domain) {
      logger.warn('email_service_mailgun_credentials_not_configured_email_sending_won_t_work');
      return;
    }

    // Initialize Mailgun
    const mailgunClient = new Mailgun(formData);
    this.mailgun = mailgunClient.client({
      username: username,
      key: apiKey,
      url: process.env.MAILGUN_URL || 'https://api.mailgun.net',
    });
  }

  isConfigured(): boolean {
    return Boolean(this.mailgun && this.domain);
  }

  ensureConfigured(): void {
    if (!this.isConfigured()) {
      throw new EmailNotConfiguredError();
    }
  }

  async sendEmail(options: {
    to: string;
    subject: string;
    html: string;
    text: string;
    replyTo?: string;
  }): Promise<boolean> {
    if (!this.mailgun) {
      logger.warn('email_service_mailgun_not_configured_skipping_email_send');
      return false;
    }

    const messageData = {
      from: process.env.MAILGUN_FROM || `noreply@${this.domain}`,
      to: options.to,
      subject: options.subject,
      html: options.html,
      text: options.text,
      ...(options.replyTo && { 'h:Reply-To': options.replyTo }),
    };

    try {
      await this.mailgun.messages.create(this.domain, messageData);
      logger.info('email_service_email_sent_successfully');
      return true;
    } catch (error) {
      logger.error('email_service_error_sending_email', { error: error });
      throw error;
    }
  }

  async sendAdPulseReportEmail(options: {
    userId: string;
    workspaceId: string;
    to: string;
    subject: string;
    html: string;
    text: string;
  }): Promise<boolean> {
    const unsubscribeToken = TokenService.generateEmailPreferenceToken({
      userId: options.userId,
      workspaceId: options.workspaceId,
      email: options.to,
      preference: 'report_delivery_email',
    });
    const unsubscribeUrl = `${this.getApiBaseUrl()}/api/settings/email/report-delivery/disable?token=${encodeURIComponent(unsubscribeToken)}`;

    return this.sendEmail({
      to: options.to,
      subject: options.subject,
      html: `${options.html}<hr style="margin: 24px 0; border: 0; border-top: 1px solid #d9e4f2;" /><p style="margin: 0; color: #516173; font-size: 13px;">To stop only these scheduled report emails, <a href="${unsubscribeUrl}">turn off email report delivery</a>.</p>`,
      text: `${options.text}\n\n---\nTo stop only these scheduled report emails, open:\n${unsubscribeUrl}`,
    });
  }

  async sendAdPulseReportTestEmail(options: {
    to: string;
    subject: string;
    html: string;
    text: string;
  }): Promise<boolean> {
    return this.sendEmail(options);
  }

  async sendAdPulseOperatorEmail(options: {
    userId: string;
    workspaceId: string;
    to: string;
    subject: string;
    html: string;
    text: string;
  }): Promise<boolean> {
    const unsubscribeToken = TokenService.generateEmailPreferenceToken({
      userId: options.userId,
      workspaceId: options.workspaceId,
      email: options.to,
      preference: 'report_delivery_email',
    });
    const unsubscribeUrl = `${this.getApiBaseUrl()}/api/settings/email/report-delivery/disable?token=${encodeURIComponent(unsubscribeToken)}`;

    return this.sendEmail({
      to: options.to,
      subject: options.subject,
      html: `${options.html}<hr style="margin: 24px 0; border: 0; border-top: 1px solid #d9e4f2;" /><p style="margin: 0; color: #516173; font-size: 13px;">To stop AdPulse email delivery, <a href="${unsubscribeUrl}">turn off email notifications</a>.</p>`,
      text: `${options.text}\n\n---\nTo stop AdPulse email delivery, open:\n${unsubscribeUrl}`,
    });
  }

  private getApiBaseUrl(): string {
    const baseUrl =
      process.env.BACKEND_URL ||
      process.env.API_BASE_URL ||
      process.env.FRONTEND_URL ||
      '';
    return baseUrl.replace(/\/+$/, '');
  }

  async sendPasswordResetEmail(user: User): Promise<void> {
    try {
      this.ensureConfigured();

      if (!user.email) {
        throw new Error('User has no email address');
      }

      const token = TokenService.generatePasswordResetToken(user);
      const uidb64 = TokenService.encodeUserId(user.id);
      const resetBaseUrl = (process.env.FRONTEND_URL || this.getApiBaseUrl()).replace(/\/+$/, '');
      if (!resetBaseUrl) {
        throw new Error('Password reset base URL not configured');
      }
      const resetUrl = `${resetBaseUrl}/auth/reset-password/${uidb64}/${token}`;

      await this.sendEmail({
        to: user.email,
        subject: 'AdPulse password reset request',
        html: `
          <h2>AdPulse password reset</h2>
          <p>Hello ${user.name},</p>
          <p>You requested a password reset for your AdPulse account. Click the link below to reset your password:</p>
          <p><a href="${resetUrl}" style="background-color: #007bff; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px;">Reset Password</a></p>
          <p>If you didn't request this, please ignore this email.</p>
          <p>This link will expire in 1 hour.</p>
        `,
        text: `
          AdPulse password reset
          
          Hello ${user.name},
          
          You requested a password reset for your AdPulse account. Click the link below to reset your password:
          ${resetUrl}
          
          If you didn't request this, please ignore this email.
          This link will expire in 1 hour.
        `,
      });

      logger.info('email_service_password_reset_email_sent_to');
    } catch (error) {
      logger.error('email_service_error_sending_password_reset_email', { error: error });
      throw error;
    }
  }

  async sendWelcomeEmail(user: User): Promise<void> {
    try {
      if (!user.email) {
        return; // Skip if no email
      }

      await this.sendEmail({
        to: user.email,
        subject: 'Welcome to AdPulse!',
        html: `
          <h2>Welcome to AdPulse!</h2>
          <p>Hello ${user.name},</p>
          <p>Welcome to AdPulse. We're excited to have you on board.</p>
          <p>If you have any questions, please reply to this email.</p>
          <p>Best regards,<br>The AdPulse team</p>
        `,
        text: `
          Welcome to AdPulse!
          
          Hello ${user.name},
          
          Welcome to AdPulse. We're excited to have you on board.
          
          If you have any questions, please reply to this email.
          
          Best regards,
          The AdPulse team
        `,
      });

      logger.info('email_service_welcome_email_sent_to');
    } catch (error) {
      logger.error('email_service_error_sending_welcome_email', { error: error });
      // Don't throw error for welcome emails
    }
  }

  // Sent when user signs up
  async sendEmailSignupVerification(user: User): Promise<void> {
    try {
      this.ensureConfigured();

      if (!user.email) {
        throw new Error('User has no email address');
      }

      // Generate verification token
      const token = randomUUID();
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

      // Save verification token
      await prisma.emailVerification.create({
        data: {
          userId: user.id,
          email: user.email,
          token,
          expiresAt,
        },
      });

      const apiBaseUrl = this.getApiBaseUrl();
      const verificationUrl = `${apiBaseUrl}/api/auth/verify-email?token=${token}`;

      await this.sendEmail({
        to: user.email,
        subject: 'Verify your AdPulse email address',
        html: `
          <h2>Welcome to AdPulse!</h2>
          <p>Hello ${user.name},</p>
          <p>Thank you for signing up! Please verify your email address by clicking the button below:</p>
          <p style="margin: 30px 0;">
            <a href="${verificationUrl}" style="background-color: #4361EE; color: white; padding: 12px 30px; text-decoration: none; border-radius: 6px; display: inline-block;">Verify Email</a>
          </p>
          <p>Or copy and paste this link into your browser:</p>
          <p style="word-break: break-all; color: #666;">${verificationUrl}</p>
          <p>This link will expire in 24 hours.</p>
          <p>If you didn't create an account, please ignore this email.</p>
          <br>
          <p>Best regards,<br>The AdPulse team</p>
        `,
        text: `
          Welcome to AdPulse!
          
          Hello ${user.name},
          
          Thank you for signing up! Please verify your email address by clicking the link below:
          
          ${verificationUrl}
          
          This link will expire in 24 hours.
          
          If you didn't create an account, please ignore this email.
          
          Best regards,
          The AdPulse team
        `,
      });

      logger.info('email_service_verification_email_sent_to');
    } catch (error) {
      logger.error('email_service_error_sending_verification_email', { error: error });
      throw error;
    }
  }

  // Sent when existing user wants to change his email
  async sendEmailChangeVerification(user: User, newEmail: string, token: string): Promise<void> {
    try {
      this.ensureConfigured();

      const apiBaseUrl = this.getApiBaseUrl();
      const verificationUrl = `${apiBaseUrl}/api/settings/email/verify-update?token=${token}`;

      await this.sendEmail({
        to: newEmail,
        subject: 'Verify your new AdPulse email address',
        html: `
          <h2>AdPulse email verification</h2>
          <p>Hello ${user.name},</p>
          <p>You requested to change your email address. Please verify your new email by clicking the link below:</p>
          <p><a href="${verificationUrl}" style="background-color: #007bff; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px;">Verify Email</a></p>
          <p>Or copy and paste this link: ${verificationUrl}</p>
          <p>This link will expire in 1 hour.</p>
          <p>If you didn't request this change, please ignore this email.</p>
        `,
        text: `
          AdPulse email verification
          
          Hello ${user.name},
          
          You requested to change your email address. Please verify your new email by clicking the link below:
          ${verificationUrl}
          
          This link will expire in 1 hour.
          
          If you didn't request this change, please ignore this email.
        `,
      });

      logger.info('email_service_email_verification_sent_to');
    } catch (error) {
      logger.error('email_service_error_sending_email_verification', { error: error });
      throw error;
    }
  }

  async sendWorkspaceInvitationEmail(options: {
    to: string;
    invitedByName: string;
    workspaceName: string;
    acceptUrl: string;
  }): Promise<void> {
    this.ensureConfigured();

    await this.sendEmail({
      to: options.to,
      subject: `You're invited to ${options.workspaceName} on AdPulse`,
      html: `
        <h2>You've been invited to AdPulse</h2>
        <p>${options.invitedByName} invited you to view the ${options.workspaceName} workspace.</p>
        <p>You will have read-only access to dashboards, reports, insights, audience, and integrations status.</p>
        <p><a href="${options.acceptUrl}" style="background-color: #4361EE; color: white; padding: 12px 30px; text-decoration: none; border-radius: 6px; display: inline-block;">Accept invitation</a></p>
        <p>Or copy and paste this link into your browser:</p>
        <p style="word-break: break-all; color: #666;">${options.acceptUrl}</p>
      `,
      text: `
        You've been invited to AdPulse

        ${options.invitedByName} invited you to view the ${options.workspaceName} workspace.
        You will have read-only access.

        Accept invitation:
        ${options.acceptUrl}
      `,
    });
  }

  // Utility method for sending bulk emails (useful for newsletters, announcements, etc.)
  async sendBulkEmail(options: {
    recipients: string[];
    subject: string;
    html: string;
    text: string;
    batchSize?: number;
  }): Promise<{ success: number; failed: number }> {
    if (!this.mailgun) {
      throw new Error('Mailgun not configured');
    }

    const { recipients, subject, html, text, batchSize = 1000 } = options;
    let success = 0;
    let failed = 0;

    // Process in batches to avoid rate limits
    for (let i = 0; i < recipients.length; i += batchSize) {
      const batch = recipients.slice(i, i + batchSize);

      try {
        const messageData = {
          from: process.env.MAILGUN_FROM || `noreply@${this.domain}`,
          to: batch,
          subject,
          html,
          text,
        };

        await this.mailgun.messages.create(this.domain, messageData);
        success += batch.length;
        logger.info('email_service_bulk_email_batch_sent_to_recipients');
      } catch (error) {
        logger.error('email_service_error_sending_bulk_email_batch', { error: error });
        failed += batch.length;
      }
    }

    return { success, failed };
  }
}
