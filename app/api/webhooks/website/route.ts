import { NextResponse } from 'next/server';
import { Resend } from 'resend';
import { supabase } from '@/lib/supabase';
import { getAppBaseUrl } from '@/lib/url';
import { sendEmailWithRetry, recordEmailSentInDb } from '@/lib/mail';
import { buildUploadUrl, renderCvInviteOrReminderEmail } from '@/lib/email-templates';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-webhook-secret',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: corsHeaders });
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);

    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { error: 'Invalid JSON request payload' },
        { status: 400, headers: corsHeaders }
      );
    }

    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const phone = String(body.phone || '').trim();
    const role = String(body.role || body.job_role || 'Cafe Staff').trim();
    const location = String(body.location || '').trim();

    if (!name || !email || !phone) {
      return NextResponse.json(
        { error: 'name, email, and phone are required' },
        { status: 400, headers: corsHeaders }
      );
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return NextResponse.json(
        { error: 'Please provide a valid email address' },
        { status: 400, headers: corsHeaders }
      );
    }

    // 1. Deduplicate by email + role if candidate already exists
    let candidateId: string | null = null;

    const { data: existingRows, error: lookupError } = await supabase
      .from('candidates')
      .select('id, phone, residing_city, questionnaire_data')
      .eq('email', email)
      .eq('role', role)
      .limit(1);

    if (lookupError) {
      console.error('Website webhook lookup error:', lookupError);
      return NextResponse.json(
        { error: `Database lookup failed: ${lookupError.message}` },
        { status: 500, headers: corsHeaders }
      );
    }

    if (existingRows && existingRows.length > 0) {
      candidateId = existingRows[0].id;
      const existingQ =
        existingRows[0].questionnaire_data &&
        typeof existingRows[0].questionnaire_data === 'object' &&
        !Array.isArray(existingRows[0].questionnaire_data)
          ? existingRows[0].questionnaire_data
          : {};

      await supabase
        .from('candidates')
        .update({
          name,
          phone,
          ...(location ? { residing_city: location } : {}),
          questionnaire_data: {
            ...existingQ,
            source: existingQ.source || 'website',
            ...(location ? { location } : {}),
          },
        })
        .eq('id', candidateId);
    } else {
      // candidates.id is a PostgreSQL uuid column
      candidateId = crypto.randomUUID();

      const { error: insertError } = await supabase.from('candidates').insert([
        {
          id: candidateId,
          name,
          email,
          phone,
          role,
          residing_city: location || null,
          status: 'invited',
          score: null,
          pre_screen_passed: true,
          questionnaire_data: {
            source: 'website',
            location: location || null,
          },
        },
      ]);

      if (insertError) {
        console.error('Website webhook insert error:', insertError);
        return NextResponse.json(
          { error: `Database insert failed: ${insertError.message}` },
          { status: 500, headers: corsHeaders }
        );
      }
    }

    // 2. Build personalized upload URL & dispatch invite email
    const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || getAppBaseUrl(req) || 'https://careers.bobalive.in').replace(
      /\/+$/,
      ''
    );
    const uploadUrl = buildUploadUrl(baseUrl, {
      id: candidateId,
      name,
      email,
      role,
    });

    const { subject, html } = renderCvInviteOrReminderEmail({
      name,
      role,
      uploadUrl,
      isReminder: false,
    });

    const gmailUser = (process.env.GMAIL_USER || 'resume.ai2026@gmail.com').trim();
    const gmailPass = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');

    if (gmailUser && gmailPass) {
      await sendEmailWithRetry({
        from: `"BobaLive Recruitment" <${gmailUser}>`,
        to: email,
        subject,
        html,
      });
    } else {
      const resendApiKey = process.env.RESEND_API_KEY;
      if (!resendApiKey) {
        return NextResponse.json(
          { error: 'Email service not configured on server.' },
          { status: 500, headers: corsHeaders }
        );
      }
      const resend = new Resend(resendApiKey);
      const { error: resendError } = await resend.emails.send({
        from: 'onboarding@resend.dev',
        to: email,
        subject,
        html,
      });
      if (resendError) {
        return NextResponse.json(
          { error: `Email dispatch failed: ${resendError.message}` },
          { status: 500, headers: corsHeaders }
        );
      }
    }

    await recordEmailSentInDb({ candidateId, email }, 'invite');

    return NextResponse.json(
      {
        success: true,
        candidateId,
        message: 'Application received and invite email sent.',
      },
      { status: 200, headers: corsHeaders }
    );
  } catch (err: any) {
    console.error('Website Intake Webhook Error:', err);
    return NextResponse.json(
      { error: err?.message || 'Internal server error' },
      { status: 500, headers: corsHeaders }
    );
  }
}
