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
  internship_deadline_warning: {
    key: "internship_deadline_warning",
    name: "Internship deadline warning",
    subject: "Your {{programTitle}} internship closes tomorrow",
    bodyHtml: shell("Your internship deadline is tomorrow", [
      "Hello {{recipientName}},",
      "Your <strong>{{programTitle}}</strong> internship will be cancelled tomorrow at {{deadline}} if it is not completed.",
      "Please finish the required work before the deadline. After cancellation, you will need to submit a new application.",
    ], "Open my internship"),
    bodyText: "Your {{programTitle}} internship will be cancelled tomorrow at {{deadline}} if it is not completed. Finish the required work before the deadline. After cancellation, you will need to submit a new application: {{actionUrl}}",
  },
  ambassador_eligibility: {
    key: "ambassador_eligibility",
    name: "Campus ambassador eligibility",
    subject: "You are eligible to apply for the Zevpra campus ambassador programme",
    bodyHtml: shell("Campus ambassador opportunity", [
      "Hello {{recipientName}},",
      "Congratulations! You have successfully completed at least {{certificateCount}} internships and received their certificates.",
      "You are now eligible to apply for our student campus ambassador programme. The programme is a voluntary, two-month opportunity to help share and support the Zevpra Intern community.",
      "The programme is free. It is not a job, employment guarantee, government programme, university credential, UGC or AICTE approved programme, and no approval from any government authority is claimed.",
      "Apply from your student portal to be considered by the admin team.",
    ], "Apply as campus ambassador"),
    bodyText: "Congratulations! You have completed at least {{certificateCount}} internships and received their certificates. You are eligible to apply for the free, voluntary two-month Zevpra student campus ambassador programme. It is not a job, employment guarantee, government programme, university credential, UGC or AICTE approved programme, and no government approval is claimed. Apply from your student portal: {{actionUrl}}",
  },
  ambassador_accepted: {
    key: "ambassador_accepted",
    name: "Campus ambassador offer and terms",
    subject: "Campus ambassador offer from {{companyName}}",
    bodyHtml: shell("Campus ambassador offer letter", [
      "Hello {{recipientName}},",
      "We are pleased to offer you a place in the {{companyName}} student campus ambassador programme.",
      "Your two-month term starts on <strong>{{startDate}}</strong> and ends on <strong>{{endDate}}</strong>.",
      "Ambassador letter: you may share our public internship information, guide interested students to the website, and provide honest community feedback. Use only approved public information and represent the organisation respectfully.",
      "Terms and regulations: this is a free, voluntary student programme; it is not employment, a paid role, a partnership, a government programme, or a promise of a job, stipend, placement or future selection. Zevpra Intern does not claim government, university, UGC or AICTE approval for its internships, certificates or ambassador programme. Do not collect money, passwords, OTPs, private documents or unauthorised fees from students. Do not make accreditation, employment, earnings or certificate claims that are not published on the website. Respect privacy, intellectual property, anti-spam rules and applicable law. The organisation may withdraw the programme or end participation for misconduct, false claims, harassment, fraud or misuse of the website.",
      "After completing the full two-month term, you may receive a certificate of appreciation for the months completed, subject to admin confirmation.",
    ], "Open ambassador details"),
    bodyText: "Campus ambassador offer letter from {{companyName}}. Your two-month term starts {{startDate}} and ends {{endDate}}. Ambassador letter: share approved public internship information, guide interested students to the website, and provide honest feedback. Terms: this is a free, voluntary student programme; it is not employment, a paid role, a partnership, a government programme, or a promise of a job, stipend, placement or future selection. We do not claim government, university, UGC or AICTE approval. Do not collect money, passwords, OTPs, private documents or unauthorised fees. Do not make unsupported accreditation, employment, earnings or certificate claims. Respect privacy, intellectual property, anti-spam rules and applicable law. Participation may end for misconduct, false claims, harassment, fraud or website misuse. After completing the full term, you may receive a certificate of appreciation. Details: {{actionUrl}}",
  },
  ambassador_rejected: {
    key: "ambassador_rejected",
    name: "Campus ambassador application update",
    subject: "Update on your campus ambassador application",
    bodyHtml: shell("Ambassador application update", ["Hello {{recipientName}},", "Your campus ambassador application was not accepted at this time.", "Reason: {{reason}}", "You may continue completing internships and participating in the student portal." ]),
    bodyText: "Your campus ambassador application was not accepted at this time. Reason: {{reason}}",
  },
  ambassador_completed: {
    key: "ambassador_completed",
    name: "Campus ambassador certificate of appreciation",
    subject: "Your campus ambassador certificate of appreciation",
    bodyHtml: shell("Certificate of appreciation", [
      "Hello {{recipientName}},",
      "Thank you for completing your two-month campus ambassador programme from {{startDate}} to {{endDate}}.",
      "Your certificate of appreciation is issued with certificate ID <strong>{{certificateId}}</strong> and is available in your student portal.",
      "This certificate recognises participation in our voluntary programme. It is not a government, university, UGC or AICTE credential and does not guarantee employment.",
    ], "View my ambassador certificate"),
    bodyText: "Thank you for completing the campus ambassador programme from {{startDate}} to {{endDate}}. Your certificate of appreciation ID is {{certificateId}}. View it in your student portal: {{actionUrl}}. It is not a government, university, UGC or AICTE credential and does not guarantee employment.",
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
    bodyHtml: shell("Congratulations on your mentor appointment", [
      "Hello {{recipientName}},",
      "Congratulations! You have been appointed as a <strong>{{roleTitle}}</strong> at {{companyName}}. We are pleased to welcome you to the team.",
      "Your account email is <strong>{{emailAddress}}</strong>. Use the secure password setup link below to create or change your password. This link expires in {{expiryHours}} hours and can only be used once.",
      "After setting your password, visit the mentor login page at <a href=\"{{loginUrl}}\">{{loginUrl}}</a>. We will email you a one-time code to complete sign-in.",
      "You can visit the website at <a href=\"{{websiteUrl}}\">{{websiteUrl}}</a>.",
      "We look forward to your contribution as a mentor. Please keep your credentials private and never share one-time codes.",
      "For security, do not forward this invitation link.",
    ], "Set up or change your password"),
    bodyText: "Hello {{recipientName}},\n\nCongratulations! You have been appointed as a {{roleTitle}} at {{companyName}}.\n\nYour account email is {{emailAddress}}. Use this secure one-time link to set up or change your password within {{expiryHours}} hours: {{actionUrl}}\n\nAfter setting your password, sign in at {{loginUrl}}. We will email you a one-time code to complete sign-in.\n\nWebsite: {{websiteUrl}}\n\nWe look forward to your contribution as a mentor. Keep your credentials private and never share one-time codes. Do not forward this invitation link.",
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
