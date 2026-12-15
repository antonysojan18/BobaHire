import { NextResponse } from 'next/server';
import { sendEmailWithRetry, recordEmailSentInDb } from '@/lib/mail';
import { getAppBaseUrl } from '@/lib/url';
import { buildUploadUrl, renderCvInviteOrReminderEmail } from '@/lib/email-templates';

// Allow up to 60s for batch email dispatch on Vercel
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);

    if (!body || !Array.isArray(body.candidates) || body.candidates.length === 0) {
      return NextResponse.json(
        { error: 'Invalid payload: candidates array is required' },
        { status: 400 }
      );
    }

    const candidates = body.candidates as Array<{
      id: string;
      name: string;
      email: string;
      role: string;
      phone?: string;
      location?: string;
    }>;

    const action = String(body.action || 'invite').trim().toLowerCase();
    const isReminder = action === 'reminder';

    const baseUrl = getAppBaseUrl(req);
    const gmailUser = (process.env.GMAIL_USER || 'resume.ai2026@gmail.com').trim();

    let sentCount = 0;
    const failedList: Array<{ name: string; email: string; error: string }> = [];

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const name = String(c.name || 'Candidate').trim();
      const email = String(c.email || '').trim().toLowerCase();
      const role = String(c.role || 'Open Position').trim();

      if (!email || !email.includes('@')) {
        failedList.push({ name, email, error: 'Invalid email address' });
        continue;
      }

      // Safe pacing delay between emails over the pooled connection (900ms)
      if (i > 0) {
        await new Promise((resolve) => setTimeout(resolve, 900));
      }

      const uploadUrl = buildUploadUrl(baseUrl, {
        id: c.id,
        name,
        email,
        role,
      });

      const { subject, html: htmlContent } = renderCvInviteOrReminderEmail({
        name,
        role,
        uploadUrl,
        isReminder,
      });

      try {
        await sendEmailWithRetry({
          from: `"BobaLive Recruitment" <${gmailUser}>`,
          to: email,
          subject,
          html: htmlContent,
        });
        sentCount++;
        await recordEmailSentInDb({ candidateId: c.id, email }, action);
      } catch (err: any) {
        const errMsg = err?.message || 'SMTP delivery failed';
        console.error(`Failed to send email to ${email}:`, errMsg);
        failedList.push({ name, email, error: errMsg });

        // If Google has placed an active security cooldown (454 / tempauth), stop immediately
        // so we don't hammer the server and prolong Google's temporary lockout!
        if (errMsg.includes('454') || errMsg.includes('Too many login attempts')) {
          console.warn('[Gmail Rate Limit] Active security cooldown detected. Halting remaining candidates in batch.');
          for (let j = i + 1; j < candidates.length; j++) {
            failedList.push({
              name: String(candidates[j].name || 'Candidate').trim(),
              email: String(candidates[j].email || '').trim().toLowerCase(),
              error: 'Skipped: Google security cool-down in progress (454)',
            });
          }
          break;
        }
      }
    }

    return NextResponse.json({
      success: true,
      total: candidates.length,
      sentCount,
      failedCount: failedList.length,
      failedCandidates: failedList,
    });
  } catch (err: any) {
    console.error('Batch Invite API Error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to process batch email invites' },
      { status: 500 }
    );
  }
}
