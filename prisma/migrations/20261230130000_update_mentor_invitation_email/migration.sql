-- Refresh the existing editable staff invitation so already-seeded deployments
-- also send the mentor-specific website, login and password setup details.
UPDATE "email_templates"
SET
  "subject" = 'Congratulations on your {{roleTitle}} appointment at {{companyName}}',
  "body_html" = $$<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#111827;max-width:560px"><h2 style="margin:0 0 16px">Congratulations on your mentor appointment</h2><p style="margin:0 0 12px">Hello {{recipientName}},</p><p style="margin:0 0 12px">Congratulations! You have been appointed as a <strong>{{roleTitle}}</strong> at {{companyName}}. We are pleased to welcome you to the team.</p><p style="margin:0 0 12px">Your account email is <strong>{{emailAddress}}</strong>. Use the secure password setup link below to create or change your password. This link expires in {{expiryHours}} hours and can only be used once.</p><p style="margin:20px 0"><a href="{{actionUrl}}" style="background:#4f46e5;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none">Set up or change your password</a></p><p style="margin:0 0 12px">After setting your password, visit the mentor login page at <a href="{{loginUrl}}">{{loginUrl}}</a>. We will email you a one-time code to complete sign-in.</p><p style="margin:0 0 12px">You can visit the website at <a href="{{websiteUrl}}">{{websiteUrl}}</a>.</p><p style="margin:0 0 12px">We look forward to your contribution as a mentor. Please keep your credentials private and never share one-time codes.</p><p style="margin:0 0 12px">For security, do not forward this invitation link.</p><p style="margin:24px 0 0;color:#6b7280;font-size:13px">This is an automated message from {{companyName}}. Never share one-time codes or private links with anyone.</p></div>$$,
  "body_text" = $$Hello {{recipientName}},

Congratulations! You have been appointed as a {{roleTitle}} at {{companyName}}.

Your account email is {{emailAddress}}. Use this secure one-time link to set up or change your password within {{expiryHours}} hours: {{actionUrl}}

After setting your password, sign in at {{loginUrl}}. We will email you a one-time code to complete sign-in.

Website: {{websiteUrl}}

We look forward to your contribution as a mentor. Keep your credentials private and never share one-time codes. Do not forward this invitation link.$$ 
WHERE "key" = 'staff_invitation';
