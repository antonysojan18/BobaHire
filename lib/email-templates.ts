export function buildUploadUrl(
  baseUrl: string,
  params: {
    id?: string | null;
    name?: string | null;
    email?: string | null;
    role?: string | null;
  }
): string {
  const cleanBase = (baseUrl || 'https://careers.bobalive.in').replace(/\/+$/, '');
  const search = new URLSearchParams();
  if (params.id) search.set('id', params.id);
  if (params.name) search.set('name', params.name);
  if (params.email) search.set('email', params.email);
  if (params.role) search.set('role', params.role);
  return `${cleanBase}/upload?${search.toString()}`;
}

function wrapEmailShell({
  role,
  accentColor = '#a53861',
  badgeText,
  bodyHtml,
  footerNote,
}: {
  role?: string;
  accentColor?: string;
  badgeText?: string;
  bodyHtml: string;
  footerNote?: string;
}): string {
  return `
    <div style="background-color: #f4f5f7; padding: 32px 16px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width: 560px; margin: 0 auto; background-color: #ffffff; border-radius: 16px; overflow: hidden; border: 1px solid #e2e8f0; box-shadow: 0 8px 24px rgba(15, 23, 42, 0.06);">
        <tr>
          <td style="background: linear-gradient(135deg, ${accentColor} 0%, #7c2446 100%); background-color: ${accentColor}; padding: 28px 32px; text-align: center;">
            <h1 style="margin: 0; color: #ffffff; font-size: 24px; font-weight: 800; letter-spacing: -0.3px;">
              BobaLive Careers
            </h1>
            ${
              badgeText || role
                ? `<div style="margin-top: 10px;">
                    <span style="display: inline-block; background-color: rgba(255, 255, 255, 0.18); color: #ffffff; font-size: 12px; font-weight: 700; padding: 5px 12px; border-radius: 999px; letter-spacing: 0.3px;">
                      ${badgeText ? badgeText : `Position: ${role}`}
                    </span>
                  </div>`
                : ''
            }
          </td>
        </tr>
        <tr>
          <td style="padding: 32px 32px 24px 32px; color: #334155; font-size: 15px; line-height: 1.65;">
            ${bodyHtml}
          </td>
        </tr>
        <tr>
          <td style="background-color: #f8fafc; padding: 20px 32px; border-top: 1px solid #e2e8f0; text-align: center;">
            <p style="margin: 0 0 6px 0; color: #475569; font-size: 13px; font-weight: 700;">
              BobaLive Recruitment Team
            </p>
            ${
              footerNote
                ? `<p style="margin: 0; color: #94a3b8; font-size: 12px; line-height: 1.5;">${footerNote}</p>`
                : ''
            }
          </td>
        </tr>
      </table>
    </div>
  `;
}

export function renderCvInviteOrReminderEmail({
  name,
  role,
  uploadUrl,
  isReminder = false,
}: {
  name: string;
  role: string;
  uploadUrl: string;
  isReminder?: boolean;
}): { subject: string; html: string } {
  const subject = isReminder
    ? `Reminder: Please upload your CV for ${role} — BobaLive`
    : `Next Step: Upload your CV for ${role} — BobaLive`;

  const bodyHtml = `
    <p style="margin: 0 0 16px 0; font-size: 16px; color: #0f172a;">
      Hello <strong>${name}</strong>,
    </p>
    <p style="margin: 0 0 16px 0;">
      ${
        isReminder
          ? `This is a friendly reminder regarding your application for the <strong>${role}</strong> position at BobaLive. We noticed your CV has not been uploaded yet.`
          : `Thank you for your interest in the <strong>${role}</strong> position at BobaLive!`
      }
    </p>
    <div style="background-color: #fdf2f6; border-left: 4px solid #a53861; border-radius: 8px; padding: 14px 16px; margin: 20px 0;">
      <p style="margin: 0; color: #6b1d3b; font-size: 14px; font-weight: 600;">
        Next Step: Upload your Resume (PDF)
      </p>
      <p style="margin: 4px 0 0 0; color: #7f294a; font-size: 13px;">
        Click the button below to submit your CV so our team can evaluate your profile and schedule your interview.
      </p>
    </div>
    <div style="text-align: center; margin: 28px 0 22px 0;">
      <a href="${uploadUrl}" target="_blank" style="display: inline-block; background-color: #a53861; color: #ffffff; padding: 14px 32px; border-radius: 10px; text-decoration: none; font-weight: 700; font-size: 15px; box-shadow: 0 4px 12px rgba(165, 56, 97, 0.28);">
        Upload Your Resume &rarr;
      </a>
    </div>
    <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; margin-top: 16px;">
      <p style="margin: 0 0 4px 0; font-size: 12px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.4px;">
        Direct Upload Link
      </p>
      <a href="${uploadUrl}" target="_blank" style="color: #a53861; font-size: 12px; word-break: break-all; text-decoration: underline;">
        ${uploadUrl}
      </a>
    </div>
  `;

  return {
    subject,
    html: wrapEmailShell({
      role,
      badgeText: isReminder ? `CV Upload Reminder • ${role}` : `Application Next Step • ${role}`,
      bodyHtml,
      footerNote:
        'If you did not apply for this position or have already submitted your CV, you can safely ignore this email.',
    }),
  };
}

export function renderCustomMessageEmail({
  role,
  formattedParagraphs,
  uploadUrl,
}: {
  role: string;
  formattedParagraphs: string;
  uploadUrl?: string | null;
}): string {
  const ctaHtml = uploadUrl
    ? `
      <div style="text-align: center; margin: 28px 0 20px 0;">
        <a href="${uploadUrl}" target="_blank" style="display: inline-block; background-color: #a53861; color: #ffffff; text-decoration: none; padding: 14px 32px; border-radius: 10px; font-weight: 700; font-size: 15px; box-shadow: 0 4px 12px rgba(165, 56, 97, 0.28);">
          Upload Your Resume &rarr;
        </a>
      </div>
      <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; margin-top: 12px;">
        <p style="margin: 0 0 4px 0; font-size: 12px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.4px;">
          Direct Upload Link
        </p>
        <a href="${uploadUrl}" target="_blank" style="color: #a53861; font-size: 12px; word-break: break-all; text-decoration: underline;">
          ${uploadUrl}
        </a>
      </div>
    `
    : '';

  return wrapEmailShell({
    role,
    bodyHtml: `
      <div>${formattedParagraphs}</div>
      ${ctaHtml}
    `,
    footerNote: 'If you have any questions, feel free to reply directly to this email.',
  });
}

export function renderShortlistEmail({
  name,
  role,
}: {
  name: string;
  role: string;
}): { subject: string; html: string } {
  return {
    subject: `Great news regarding your application for ${role} at BobaLive`,
    html: wrapEmailShell({
      role,
      accentColor: '#0f766e',
      badgeText: `Shortlisted • ${role}`,
      bodyHtml: `
        <p style="margin: 0 0 16px 0; font-size: 16px; color: #0f172a;">
          Hello <strong>${name}</strong>,
        </p>
        <div style="background-color: #f0fdf4; border-left: 4px solid #16a34a; border-radius: 8px; padding: 14px 16px; margin: 0 0 18px 0;">
          <p style="margin: 0; color: #166534; font-size: 14px; font-weight: 700;">
            Congratulations! You have been shortlisted.
          </p>
        </div>
        <p style="margin: 0 0 14px 0;">
          Our hiring team has reviewed your background and qualifications, and we are pleased to inform you that you have been <strong>shortlisted</strong> for the <strong>${role}</strong> position at BobaLive.
        </p>
        <p style="margin: 0;">
          Our recruitment team is finalizing interview schedules and will reach out shortly with your interview invitation and calendar invite.
        </p>
      `,
    }),
  };
}

export function renderRejectEmail({
  name,
  role,
}: {
  name: string;
  role: string;
}): { subject: string; html: string } {
  return {
    subject: `Update regarding your application for ${role} at BobaLive`,
    html: wrapEmailShell({
      role,
      accentColor: '#475569',
      badgeText: `Application Update • ${role}`,
      bodyHtml: `
        <p style="margin: 0 0 16px 0; font-size: 16px; color: #0f172a;">
          Hello <strong>${name}</strong>,
        </p>
        <p style="margin: 0 0 14px 0;">
          Thank you for taking the time to apply and share your background with us for the <strong>${role}</strong> position at BobaLive.
        </p>
        <p style="margin: 0 0 14px 0;">
          After careful review of all applications against our current store requirements, we have decided to proceed with other candidates at this time.
        </p>
        <p style="margin: 0;">
          We appreciate your interest in BobaLive and will keep your profile in our talent pool for future openings that match your skills.
        </p>
      `,
    }),
  };
}

export function renderInterviewEmail({
  name,
  role,
  formattedDate,
  location,
  gcalUrl,
}: {
  name: string;
  role: string;
  formattedDate: string;
  location?: string;
  gcalUrl: string;
}): { subject: string; html: string } {
  return {
    subject: `Interview Invitation: ${role} Position — BobaLive`,
    html: wrapEmailShell({
      role,
      accentColor: '#5f7f7a',
      badgeText: `Interview Invitation • ${role}`,
      bodyHtml: `
        <p style="margin: 0 0 16px 0; font-size: 16px; color: #0f172a;">
          Hello <strong>${name}</strong>,
        </p>
        <p style="margin: 0 0 18px 0;">
          We are excited to invite you for an interview for the <strong>${role}</strong> position with BobaLive!
        </p>
        <div style="background-color: #f8fafc; border: 1px solid #cbd5e1; border-left: 4px solid #5f7f7a; padding: 18px; border-radius: 10px; margin: 20px 0;">
          <p style="margin: 0 0 6px 0; color: #475569; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.6px;">
            Scheduled Interview Date &amp; Time
          </p>
          <p style="margin: 0; color: #0f172a; font-size: 17px; font-weight: 800;">
            ${formattedDate}
          </p>
          ${location ? `<p style="margin: 8px 0 0 0; color: #475569; font-size: 13px;">Location: <strong>${location}</strong></p>` : ''}
        </div>
        <div style="text-align: center; margin: 24px 0;">
          <a href="${gcalUrl}" target="_blank" style="display: inline-block; background-color: #0284c7; color: #ffffff; text-decoration: none; padding: 13px 26px; border-radius: 10px; font-weight: 700; font-size: 14px; box-shadow: 0 4px 10px rgba(2, 132, 199, 0.25);">
            Add to Google Calendar &rarr;
          </a>
        </div>
        <p style="margin: 0; color: #64748b; font-size: 13px;">
          A calendar invitation file (<code>.ics</code>) is also attached to this email. If you need to request a reschedule, please reply directly to this email.
        </p>
      `,
    }),
  };
}
