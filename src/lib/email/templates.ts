import { getBranding } from "../config/branding";

/**
 * Email rendering.
 *
 * Templates are stored in the email_templates table so administrators can edit
 * subject lines and copy without a deployment. The fallbacks below guarantee that
 * security-critical mail (verification codes, security notices) still works on a
 * fresh deployment before the seed has been run.
 *
 * Rendering is deliberately simple: {{token}} substitution with HTML escaping.
 * No template engine evaluates expressions, so a template edit cannot execute code.
 */

export type EmailVariables = Record<string, string | number | null | undefined>;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Replaces {{token}} placeholders. Unknown tokens collapse to an empty string. */
export function renderTemplate(template: string, variables: EmailVariables, escape = true): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_match, token: string) => {
    const raw = variables[token];
    if (raw === undefined || raw === null) return "";
    const text = String(raw);
    return escape ? escapeHtml(text) : text;
  });
}

/** Tokens available to every template. */
export function baseEmailVariables(): EmailVariables {
  const branding = getBranding();
  return {
    companyName: branding.companyName,
    companyShortName: branding.companyShortName,
    supportEmail: branding.supportEmail,
    appUrl: branding.appUrl,
    certificateFee: branding.certificateFee,
    currency: branding.currency,
    currentYear: new Date().getFullYear(),
  };
}

export interface EmailTemplateDefinition {
  key: string;
  name: string;
  subject: string;
  bodyHtml: string;
  bodyText: string;
}

function shell(heading: string, lines: string[], ctaLabel?: string): string {
  const paragraphs = lines.map((line) => `<p style="margin:0 0 12px">${line}</p>`).join("");
  const cta = ctaLabel
    ? `<p style="margin:20px 0"><a href="{{actionUrl}}" style="background:#4f46e5;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none">${ctaLabel}</a></p>`
    : "";
  return [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#111827;max-width:560px">',
    `<h2 style="margin:0 0 16px">${heading}</h2>`,
    paragraphs,
    cta,
    '<p style="margin:24px 0 0;color:#6b7280;font-size:13px">',
    "This is an automated message from {{companyName}}. Never share one-time codes or private links with anyone.",
    "</p>",
    "</div>",
  ].join("");
}

/**
 * Fallback templates. The seeded database rows are the canonical, admin-editable
 * versions; these exist so a security-critical email can always be delivered.
 */
export const FALLBACK_EMAIL_TEMPLATES: Record<string, EmailTemplateDefinition> = {
  otp_code: {
    key: "otp_code",
    name: "Email OTP",
    subject: "{{companyName}} {{purposeLabel}} OTP",
    bodyHtml: shell("Your {{purposeLabel}} OTP", [
      "Hello {{recipientName}},",
      "This code is to {{purposeAction}}. It expires in {{expiryMinutes}} minutes.",
      '<span style="font-size:28px;letter-spacing:6px;font-weight:bold">{{code}}</span>',
      "If you did not request this code you can ignore this email.",
    ]),
    bodyText:
      "Your {{companyName}} {{purposeLabel}} OTP is {{code}}. Use it to {{purposeAction}}. It expires in {{expiryMinutes}} minutes.",
  },
  deadline_reminder: {
    key: "deadline_reminder",
    name: "Task and project deadline reminder",
    subject: "Reminder: {{itemType}} deadline in 5 hours",
    bodyHtml: shell("Deadline reminder", [
      "Hello {{recipientName}},",
      "Your {{itemType}} <strong>{{itemTitle}}</strong> is due at {{dueAt}}.",
      "Submit before the deadline to avoid a 10% deduction from this item's maximum marks.",
    ], "Open your work"),
    bodyText: "Your {{itemType}} {{itemTitle}} is due at {{dueAt}}. Submit before the deadline to avoid a 10% deduction from this item's maximum marks: {{actionUrl}}",
  },
  internship_inactivity_reminder: {
    key: "internship_inactivity_reminder",
    name: "Internship inactivity reminder",
    subject: "Action needed: start your {{programTitle}} internship",
    bodyHtml: shell("Your internship needs your attention", [
      "Hello {{recipientName}},",
      "You registered for <strong>{{programTitle}}</strong>, but we have not recorded any task or project activity yet.",
      "Please start your internship now. Your deadline is {{deadline}} and it is approaching.",
      "Work submitted after the deadline may receive reduced marks (10% of the applicable maximum marks).",
      "If you have a valid reason for not starting, please contact our support team at <a href=\"mailto:{{supportEmail}}\">{{supportEmail}}</a>.",
    ], "Start my internship"),
    bodyText: "You registered for {{programTitle}}, but we have not recorded any task or project activity yet. Please start now. Your deadline is {{deadline}} and it is approaching. Work submitted after the deadline may receive reduced marks (10% of the applicable maximum marks). If you have a valid reason, contact {{supportEmail}}. Start: {{actionUrl}}",
  },
  welcome: {
    key: "welcome",
    name: "Welcome",
    subject: "Welcome to {{companyName}}",
    bodyHtml: shell(
      "Welcome aboard",
      [
        "Hello {{recipientName}},",
        "Your account is ready. You can now browse internship programs and apply - joining is free.",
      ],
      "Open your dashboard",
    ),
    bodyText: "Welcome to {{companyName}}. Open your dashboard: {{actionUrl}}",
  },
  staff_invitation: {
    key: "staff_invitation",
    name: "Staff invitation",
    subject: "Your {{roleTitle}} appointment at {{companyName}}",
    bodyHtml: shell("Your staff appointment", [
      "Hello {{recipientName}},",
      "You have been appointed as a <strong>{{roleTitle}}</strong> at {{companyName}}. We are pleased to welcome you to the team.",
      "Use the secure link below to activate your account and choose your password. This link expires in {{expiryHours}} hours and can only be used once.",
      "Your sign-in email is {{emailAddress}}. After setup, sign in at {{loginUrl}} using your email address and password. We will email you a one-time code to complete sign-in.",
      "For security, do not forward this invitation link.",
    ], "Set up your account"),
    bodyText: "Hello {{recipientName}},\n\nYou have been appointed as a {{roleTitle}} at {{companyName}}.\n\nYour sign-in email is {{emailAddress}}. Set your password using this one-time link within {{expiryHours}} hours: {{actionUrl}}\n\nAfter setup, sign in at {{loginUrl}} with your email and password. We will email you a one-time code to complete sign-in. Do not forward this invitation link.",
  },
  security_alert: {
    key: "security_alert",
    name: "Security notification",
    subject: "Security notice for your account",
    bodyHtml: shell("Security notice", [
      "Hello {{recipientName}},",
      "{{activity}}",
      "If this was not you, contact support immediately at {{supportEmail}}.",
    ]),
    bodyText: "Security notice: {{activity}}",
  },
};

export function getFallbackTemplate(key: string): EmailTemplateDefinition | null {
  return FALLBACK_EMAIL_TEMPLATES[key] ?? null;
}
