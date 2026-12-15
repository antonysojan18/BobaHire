import { NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import { Resend } from 'resend';
import { sendWhatsAppMessage } from '@/lib/whatsapp';
import { sendEmailWithRetry, recordEmailSentInDb } from '@/lib/mail';
import { getAppBaseUrl } from '@/lib/url';
import {
  buildUploadUrl,
  renderCvInviteOrReminderEmail,
  renderCustomMessageEmail,
  renderShortlistEmail,
  renderRejectEmail,
  renderInterviewEmail,
} from '@/lib/email-templates';

function formatUtcIcsDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
}

function generateIcsContent({
  uid,
  name,
  email,
  role,
  startDate,
  endDate,
  organizerEmail,
  formattedDate,
  phone,
  location,
}: {
  uid: string;
  name: string;
  email: string;
  role: string;
  startDate: Date;
  endDate: Date;
  organizerEmail: string;
  formattedDate: string;
  phone?: string;
  location?: string;
}): string {
  const dtStamp = formatUtcIcsDate(new Date());
  const dtStart = formatUtcIcsDate(startDate);
  const dtEnd = formatUtcIcsDate(endDate);

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//BobaLive//Recruitment System//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:REQUEST',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:Interview: ${name} — ${role} (BobaLive)`,
    `DESCRIPTION:Job Interview for ${role} position at BobaLive.\\nCandidate: ${name}\\nEmail: ${email}${phone ? `\\nPhone: ${phone}` : ''}${location ? `\\nLocation: ${location}` : ''}\\nScheduled Time: ${formattedDate}`,
    `LOCATION:${location || 'BobaLive Outlet / Online Interview'}`,
    'STATUS:CONFIRMED',
    `ORGANIZER;CN="BobaLive Recruitment":mailto:${organizerEmail}`,
    `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN="${name}":mailto:${email}`,
    `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=CHAIR;PARTSTAT=ACCEPTED;CN="BobaLive HR":mailto:${organizerEmail}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT30M',
    'ACTION:DISPLAY',
    `DESCRIPTION:Reminder: Interview with ${name} (${role}) in 30 minutes`,
    'END:VALARM',
    'BEGIN:VALARM',
    'TRIGGER:-PT10M',
    'ACTION:DISPLAY',
    `DESCRIPTION:Reminder: Interview with ${name} (${role}) in 10 minutes`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);

    if (!body) {
      return NextResponse.json(
        { error: 'Invalid JSON payload' },
        { status: 400 }
      );
    }

    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const phone = String(body.phone || '').trim();
    const location = String(body.location || '').trim();
    const role = String(body.role || '').trim();
    const action = String(body.action || '').trim().toLowerCase(); // 'shortlist' | 'interview' | 'reject'
    const interviewDateTime = String(body.interviewDateTime || '').trim();

    const customSubject = String(body.customSubject || '').trim();
    const customMessage = String(body.customMessage || '').trim();

    if (!name || !email || !action) {
      return NextResponse.json(
        { error: 'Missing candidate name, email, or action type' },
        { status: 400 }
      );
    }

    const gmailUser = process.env.GMAIL_USER || 'resume.ai2026@gmail.com';
    const gmailPass = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
    const hrNotificationEmail = process.env.HR_NOTIFICATION_EMAIL || process.env.HR_EMAIL || gmailUser;

    let subject = '';
    let htmlContent = '';
    let icsContent = '';

    const baseUrl = getAppBaseUrl(req);
    const fallbackUploadUrl = buildUploadUrl(baseUrl, {
      id: body.candidateId ? String(body.candidateId).trim() : null,
      name,
      email,
      role,
    });

    if (action === 'reminder' || action === 'invite') {
      const providedUrl = String(body.uploadUrl || '').trim();
      const uploadUrl =
        providedUrl && !providedUrl.includes('localhost') ? providedUrl : fallbackUploadUrl;
      const isReminder = action === 'reminder';
      const rendered = renderCvInviteOrReminderEmail({
        name,
        role,
        uploadUrl,
        isReminder,
      });
      subject = rendered.subject;
      htmlContent = rendered.html;
    } else if (action === 'custom' || action === 'message') {
      if (!customMessage) {
        return NextResponse.json(
          { error: 'Message content cannot be empty' },
          { status: 400 }
        );
      }

      const escapeHtml = (str: string) =>
        str
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#039;');

      subject = customSubject || `Message regarding your application for ${role} at BobaLive`;

      const urlRegex = /(https?:\/\/[^\s]+)/g;
      const uploadUrlMatch = customMessage.match(/https?:\/\/[^\s]+(?:\/upload\?[^\s]+)/i);
      const detectedUploadUrl = uploadUrlMatch ? uploadUrlMatch[0].replace(/[)\].,;]+$/, '') : null;
      const providedUrl = String(body.uploadUrl || '').trim();
      const looksLikeUploadReminder =
        subject.toLowerCase().includes('reminder') ||
        subject.toLowerCase().includes('upload') ||
        customMessage.toLowerCase().includes('upload your resume') ||
        customMessage.toLowerCase().includes('upload your cv');

      const uploadUrl =
        (providedUrl && !providedUrl.includes('localhost') ? providedUrl : null) ||
        detectedUploadUrl ||
        (looksLikeUploadReminder ? fallbackUploadUrl : null);

      // Filter out lines that are purely raw upload link headers/URLs if we're rendering the button
      const formattedParagraphs = customMessage
        .split('\n')
        .map((p) => p.trim())
        .filter((p) => {
          if (!p) return false;
          if (uploadUrl) {
            const low = p.toLowerCase();
            if (low === 'upload cv link:' || low === 'cv upload link:' || low.startsWith('upload cv link:') || low.startsWith('cv upload link:')) return false;
            if (p.includes('/upload?') && !p.includes(' ')) return false;
          }
          return true;
        })
        .map((p) => {
          const escaped = escapeHtml(p);
          const linked = escaped.replace(
            urlRegex,
            (url) =>
              `<a href="${url}" target="_blank" style="color: #a53861; text-decoration: underline; font-weight: bold; word-break: break-all;">${url}</a>`
          );
          return `<p style="color: #334155; line-height: 1.65; font-size: 15px; margin: 0 0 14px 0;">${linked}</p>`;
        })
        .join('');

      htmlContent = renderCustomMessageEmail({
        role,
        formattedParagraphs,
        uploadUrl,
      });
    } else if (action === 'shortlist') {
      const rendered = renderShortlistEmail({ name, role });
      subject = rendered.subject;
      htmlContent = rendered.html;
    } else if (action === 'interview') {
      const startDate = interviewDateTime ? new Date(interviewDateTime) : new Date();
      const endDate = new Date(startDate.getTime() + 45 * 60 * 1000); // 45-minute interview duration

      const formattedDate = !isNaN(startDate.getTime())
        ? startDate.toLocaleString('en-US', {
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
            hour12: true,
          })
        : interviewDateTime;

      const eventUid = `bobalive-interview-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@bobalive.com`;

      icsContent = generateIcsContent({
        uid: eventUid,
        name,
        email,
        role,
        startDate,
        endDate,
        organizerEmail: gmailUser,
        formattedDate,
        phone,
        location,
      });

      const gcalStart = formatUtcIcsDate(startDate);
      const gcalEnd = formatUtcIcsDate(endDate);
      const gcalUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(
        `Interview: ${name} — ${role} (BobaLive)`
      )}&dates=${gcalStart}/${gcalEnd}&details=${encodeURIComponent(
        `Job Interview for ${role} at BobaLive.\nCandidate: ${name}\nEmail: ${email}\nScheduled: ${formattedDate}`
      )}&location=${encodeURIComponent(location || 'BobaLive Outlet')}`;

      const rendered = renderInterviewEmail({
        name,
        role,
        formattedDate,
        location,
        gcalUrl,
      });
      subject = rendered.subject;
      htmlContent = rendered.html;
    } else if (action === 'reject') {
      const rendered = renderRejectEmail({ name, role });
      subject = rendered.subject;
      htmlContent = rendered.html;
    } else {
      return NextResponse.json({ error: 'Invalid action type' }, { status: 400 });
    }

    // Email dispatch (reusing pooled Nodemailer Gmail transporter with retry to prevent Google 421/454 throttles)
    if (gmailUser && gmailPass) {
      try {
        // 1. Send Interview Email to Candidate
        const candidateMailOptions: any = {
          from: `"BobaLive Recruitment" <${gmailUser}>`,
          to: email,
          subject,
          html: htmlContent,
        };

        if (action === 'interview' && icsContent) {
          candidateMailOptions.icalEvent = {
            filename: 'interview-invitation.ics',
            method: 'REQUEST',
            content: icsContent,
          };
          candidateMailOptions.alternatives = [
            {
              contentType: 'text/calendar; charset="utf-8"; method=REQUEST',
              content: icsContent,
            },
          ];
        }

        await sendEmailWithRetry(candidateMailOptions);
        await recordEmailSentInDb({ candidateId: body.candidateId, email }, action);

        // 2. Automatically sync to HR Google Calendar if an interview was scheduled
        if (action === 'interview' && icsContent) {
          const hrSubject = `📅 [Interview Scheduled] ${name} — ${role}`;
          const hrHtml = `
            <div style="font-family: Arial, sans-serif; max-width: 560px; padding: 20px; border: 1px solid #e2e8f0; border-radius: 10px; background-color: #ffffff;">
              <h3 style="color: #0f172a; margin-top: 0;">🔔 New Interview Scheduled</h3>
              <p style="color: #475569; font-size: 14px;">An interview has been scheduled for candidate <strong>${name}</strong>.</p>
              
              <div style="background-color: #f1f5f9; padding: 15px; border-radius: 8px; margin: 15px 0; font-size: 14px;">
                <p style="margin: 0 0 6px 0;"><strong>Candidate:</strong> ${name}</p>
                <p style="margin: 0 0 6px 0;"><strong>Role:</strong> ${role}</p>
                <p style="margin: 0 0 6px 0;"><strong>Candidate Email:</strong> ${email}</p>
                ${phone ? `<p style="margin: 0 0 6px 0;"><strong>Phone:</strong> ${phone}</p>` : ''}
                ${location ? `<p style="margin: 0 0 6px 0;"><strong>Location:</strong> ${location}</p>` : ''}
                <p style="margin: 8px 0 0 0; color: #2563eb; font-weight: bold;">📅 Time: ${interviewDateTime ? new Date(interviewDateTime).toLocaleString('en-US') : interviewDateTime}</p>
              </div>

              <p style="color: #64748b; font-size: 12px;">
                ✅ This event has been attached as an iCalendar request and will automatically sync with your Google Calendar with reminders set for 30 min and 10 min prior.
              </p>
            </div>
          `;

          await sendEmailWithRetry({
            from: `"BobaLive Recruitment" <${gmailUser}>`,
            to: hrNotificationEmail,
            subject: hrSubject,
            html: hrHtml,
            icalEvent: {
              filename: 'interview-invitation.ics',
              method: 'REQUEST',
              content: icsContent,
            },
            alternatives: [
              {
                contentType: 'text/calendar; charset="utf-8"; method=REQUEST',
                content: icsContent,
              },
            ],
          });
        }
      } catch (mailErr: any) {
        console.error('Nodemailer Error:', mailErr);
        return NextResponse.json(
          { error: `Email dispatch failed: ${mailErr.message}` },
          { status: 500 }
        );
      }
    } else {
      const resendApiKey = process.env.RESEND_API_KEY;
      if (!resendApiKey) {
        return NextResponse.json(
          { error: 'Email service not configured. Please configure GMAIL_USER and GMAIL_APP_PASSWORD.' },
          { status: 500 }
        );
      }
      const resend = new Resend(resendApiKey);

      const { error: resendError } = await resend.emails.send({
        from: 'onboarding@resend.dev',
        to: email,
        subject,
        html: htmlContent,
      });

      if (resendError) {
        console.error('Resend Error:', resendError);
        return NextResponse.json(
          { error: `Email dispatch failed: ${resendError.message}` },
          { status: 500 }
        );
      }
    }

    // Optional WhatsApp dispatch ONLY when explicitly requested
    let whatsappDispatched = false;
    let whatsappResult: any = null;
    const shouldSendWhatsapp = body.sendWhatsapp === true && !!phone;

    if (shouldSendWhatsapp) {
      const uploadUrl = String(body.uploadUrl || '').trim();
      try {
        whatsappResult = await sendWhatsAppMessage({
          name,
          phone,
          role,
          uploadUrl,
          type: action === 'reminder' ? 'reminder' : 'custom',
          customMessage: action !== 'reminder' ? customMessage : undefined,
        });
        whatsappDispatched = !!whatsappResult?.success;
      } catch (waErr) {
        console.error('WhatsApp send error in send-status-email:', waErr);
      }
    }

    return NextResponse.json({
      success: true,
      emailDispatched: true,
      whatsappDispatched,
      whatsappResult,
    });
  } catch (err: any) {
    console.error('Send Status Email Error:', err);
    return NextResponse.json({ error: err.message || 'Server error' }, { status: 500 });
  }
}
