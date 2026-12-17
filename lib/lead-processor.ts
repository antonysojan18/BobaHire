import { supabase } from '@/lib/supabase';
import { evaluateMetaScreening } from '@/lib/meta-screening';
import nodemailer from 'nodemailer';
import { Resend } from 'resend';
import { getAppBaseUrl } from '@/lib/url';
import { sendWhatsAppMessage } from '@/lib/whatsapp';
import { sendEmailWithRetry } from '@/lib/mail';
import { buildUploadUrl, renderCvInviteOrReminderEmail } from '@/lib/email-templates';

export interface RawLeadData {
  name: string;
  email: string;
  phone?: string;
  roleInput?: string;
  metaLeadId?: string;
  homeState?: string;
  residingCity?: string;
  leadStatus?: string;
  fields?: Record<string, any>;
  sendInvites?: boolean;
}

export interface ProcessLeadResult {
  candidateId: string;
  name: string;
  email: string;
  phone?: string | null;
  role: string;
  isExisting: boolean;
  emailDispatched: boolean;
  whatsappDispatched: boolean;
  whatsappResult?: any;
  normalizedRole: string;
  questionnaire: Record<string, any>;
}

export interface GoogleSheetExportInfo {
  exportUrl: string;
  sheetId: string;
  gid: string | null;
  candidateUrls: string[];
}

/**
 * Extracts the CSV export URL and fallback candidate endpoints from any public or shared Google Sheets link.
 * Supports standard spreadsheets, published-to-web links, and Google Drive links.
 */
export function extractGoogleSheetExportUrl(inputUrl: string): GoogleSheetExportInfo | null {
  try {
    if (!inputUrl || typeof inputUrl !== 'string') return null;

    let rawUrl = inputUrl.trim().replace(/^["'<]+|["'>]+$/g, '').trim();
    if (!rawUrl.includes('docs.google.com/spreadsheets') && !rawUrl.includes('drive.google.com')) {
      return null;
    }

    // 1. Published to web format: /spreadsheets/d/e/{pubId}/pub...
    const pubMatch = rawUrl.match(/\/d\/e\/([a-zA-Z0-9-_]+)/);
    if (pubMatch && pubMatch[1]) {
      const pubId = pubMatch[1];
      const gidMatch = rawUrl.match(/[?&#]gid=([0-9]+)/);
      const gid = gidMatch && gidMatch[1] ? gidMatch[1] : null;

      const candidateUrls: string[] = [];
      if (gid) {
        candidateUrls.push(`https://docs.google.com/spreadsheets/d/e/${pubId}/pub?output=csv&gid=${gid}`);
      }
      candidateUrls.push(`https://docs.google.com/spreadsheets/d/e/${pubId}/pub?output=csv`);

      return {
        exportUrl: candidateUrls[0],
        sheetId: pubId,
        gid,
        candidateUrls,
      };
    }

    // 2. Google Drive viewer link: drive.google.com/file/d/{id} or drive.google.com/open?id={id}
    let sheetId = '';
    const driveMatch =
      rawUrl.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9-_]+)/) ||
      rawUrl.match(/drive\.google\.com\/open\?id=([a-zA-Z0-9-_]+)/);

    if (driveMatch && driveMatch[1]) {
      sheetId = driveMatch[1];
    } else {
      // 3. Standard Google Sheets URL: /spreadsheets/d/{sheetId}
      const idMatch = rawUrl.match(/\/d\/([a-zA-Z0-9-_]+)/);
      if (idMatch && idMatch[1]) {
        sheetId = idMatch[1];
      }
    }

    if (!sheetId) {
      return null;
    }

    // Match gid (tab id) if present
    const gidParamMatch = rawUrl.match(/[?&#]gid=([0-9]+)/);
    const gid = gidParamMatch && gidParamMatch[1] ? gidParamMatch[1] : null;

    const candidateUrls: string[] = [];

    if (gid) {
      // When gid is explicitly in the URL:
      // Try standard export with gid -> GViz with gid -> default export -> default GViz
      candidateUrls.push(`https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`);
      candidateUrls.push(`https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&gid=${gid}`);
      candidateUrls.push(`https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv`);
      candidateUrls.push(`https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv`);
    } else {
      // When NO gid is in the URL:
      // DO NOT default to gid=0, because modern sheets may not have tab 0 (which triggers Google 400 Bad Request)!
      // Try default export (exports first tab) -> default GViz -> explicit gid=0 export -> explicit gid=0 GViz
      candidateUrls.push(`https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv`);
      candidateUrls.push(`https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv`);
      candidateUrls.push(`https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=0`);
      candidateUrls.push(`https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&gid=0`);
    }

    return {
      exportUrl: candidateUrls[0],
      sheetId,
      gid,
      candidateUrls,
    };
  } catch (err) {
    console.error('Error extracting Google Sheet export URL:', err);
    return null;
  }
}

/**
 * Robust normalizer for rows coming from Meta Ads CSV exports, Meta CRM Google Sheets, or Zapier.
 * Handles diverse header names gracefully.
 */
export function normalizeMetaRow(row: Record<string, any>): {
  name: string;
  email: string;
  phone: string;
  roleInput: string;
  metaLeadId: string;
  homeState: string;
  residingCity: string;
  leadStatus: string;
  fields: Record<string, any>;
} {
  const getField = (...candidates: string[]): string => {
    const keys = Object.keys(row);
    for (const target of candidates) {
      const cleanTarget = target.toLowerCase().replace(/[^a-z0-9]/g, '');
      const match = keys.find(
        (k) => k.toLowerCase().replace(/[^a-z0-9]/g, '') === cleanTarget
      );
      if (match && row[match] !== undefined && row[match] !== null && String(row[match]).trim() !== '') {
        return String(row[match]).trim();
      }
    }
    // Partial substring fallback
    for (const target of candidates) {
      const cleanTarget = target.toLowerCase().replace(/[^a-z0-9]/g, '');
      const match = keys.find((k) =>
        k.toLowerCase().replace(/[^a-z0-9]/g, '').includes(cleanTarget)
      );
      if (match && row[match] !== undefined && row[match] !== null && String(row[match]).trim() !== '') {
        return String(row[match]).trim();
      }
    }
    return '';
  };

  // Name extraction
  let name = getField('full_name', 'fullname', 'name', 'candidate_name', 'applicant_name', 'student_name', 'candidate');
  if (!name) {
    const firstName = getField('first_name', 'firstname');
    const lastName = getField('last_name', 'lastname');
    if (firstName || lastName) {
      name = `${firstName} ${lastName}`.trim();
    }
  }
  if (!name) name = 'Candidate';

  // Email extraction
  const email = getField('email', 'email_address', 'emailaddress', 'candidate_email', 'email_id', 'emailid', 'mail', 'candidate_email_address').toLowerCase();

  // Phone extraction
  let phone = getField('phone_number', 'phonenumber', 'phone', 'phone_no', 'phoneno', 'mobile', 'mobile_number', 'contact_number', 'contact_no', 'contact', 'whatsapp', 'whatsapp_number');
  // Clean phone number (keep leading + or digits)
  phone = phone.replace(/[^\d+]/g, '');

  // Role extraction
  const roleInput = getField(
    'job_role',
    'role',
    'position',
    'job_title',
    'form_name',
    'ad_name',
    'campaign_name',
    'what_position_are_you_applying_for'
  );

  // Meta Lead ID
  const metaLeadId = getField('id', 'lead_id', 'meta_lead_id', 'meta_id');

  // Location / State
  const homeState = getField('home_state', 'state', 'please_select_your_home_state') || 'Kerala';
  const residingCity = getField('residing_city', 'city', 'location', 'current_city') || 'Kochi';

  // Meta CRM Lead Status
  const leadStatus = getField('lead_status', 'leadstatus', 'meta_lead_status', 'status');

  return {
    name,
    email,
    phone,
    roleInput,
    metaLeadId,
    homeState,
    residingCity,
    leadStatus,
    fields: row,
  };
}

/**
 * Process a single candidate lead: evaluates screening, creates/updates in Supabase,
 * and sends email / WhatsApp invitations if requested.
 */
export async function processCandidateLead(
  leadData: RawLeadData,
  req?: Request
): Promise<ProcessLeadResult> {
  const name = String(leadData.name || '').trim() || 'Candidate';
  const email = String(leadData.email || '').trim().toLowerCase();
  const phone = String(leadData.phone || '').trim();
  const roleInput = String(leadData.roleInput || 'Cafe Staff').trim();
  const metaLeadId = String(leadData.metaLeadId || '').trim();
  const homeState = String(leadData.homeState || 'Kerala').trim();
  const residingCity = String(leadData.residingCity || 'Kochi').trim();
  const rawLeadStatus = String(leadData.leadStatus || '').trim().toUpperCase();
  const fields = leadData.fields || {};
  const shouldSendInvites = leadData.sendInvites !== false; // Default true

  if (!email || !email.includes('@')) {
    throw new Error('A valid candidate email address is required');
  }

  // Run Meta Lead Screening Evaluation Logic
  const screening = evaluateMetaScreening(roleInput, fields);
  if (rawLeadStatus) {
    screening.questionnaire.lead_status = rawLeadStatus;
    screening.questionnaire.meta_feedback_status = rawLeadStatus;
  }

  // Build payload for Supabase database
  const payload: any = {
    id: crypto.randomUUID(),
    name,
    email,
    phone: phone || null,
    role: screening.normalizedRole,
    residing_city: residingCity || 'Kochi',
    home_state: homeState || 'Kerala',
    meta_lead_id: metaLeadId || null,
    questionnaire_data: screening.questionnaire,
    pre_screen_passed: true,
    status: 'invited',
  };
  if (rawLeadStatus) {
    payload.meta_feedback_status = rawLeadStatus;
  }

  let candidateData: any = null;
  let isExisting = false;

  // 1. Check if candidate already exists in Supabase
  try {
    const { data: existingRecords } = await supabase
      .from('candidates')
      .select('*')
      .eq('email', email)
      .limit(1);

    if (existingRecords && existingRecords.length > 0) {
      candidateData = existingRecords[0];
      isExisting = true;

      // Update phone/meta_lead_id/lead_status if missing or changed
      const updateData: any = {};
      if (phone && candidateData.phone !== phone) updateData.phone = phone;
      if (metaLeadId && !candidateData.meta_lead_id) updateData.meta_lead_id = metaLeadId;
      if (rawLeadStatus) {
        const currQ = candidateData.questionnaire_data || {};
        updateData.questionnaire_data = {
          ...currQ,
          lead_status: rawLeadStatus,
          meta_feedback_status: rawLeadStatus,
        };
        updateData.meta_feedback_status = rawLeadStatus;
      }

      if (Object.keys(updateData).length > 0) {
        try {
          const { data: updatedRecord, error: updateErr } = await supabase
            .from('candidates')
            .update(updateData)
            .eq('id', candidateData.id)
            .select();

          if (updateErr) {
            delete updateData.meta_feedback_status;
            const { data: retryRecord } = await supabase
              .from('candidates')
              .update(updateData)
              .eq('id', candidateData.id)
              .select();
            if (retryRecord && retryRecord.length > 0) {
              candidateData = retryRecord[0];
            }
          } else if (updatedRecord && updatedRecord.length > 0) {
            candidateData = updatedRecord[0];
          }
        } catch (updateErr) {
          console.warn('Could not update existing candidate record:', updateErr);
        }
      }
    }
  } catch (checkErr) {
    console.warn('Pre-check candidate error:', checkErr);
  }

  // 2. If not found in DB, insert full payload
  if (!candidateData) {
    // Immediate double check to prevent concurrency race conditions from simultaneous syncs
    try {
      const { data: raceRecords } = await supabase
        .from('candidates')
        .select('*')
        .eq('email', email)
        .limit(1);

      if (raceRecords && raceRecords.length > 0) {
        candidateData = raceRecords[0];
        isExisting = true;
      }
    } catch (raceErr) {
      console.warn('Race condition check error:', raceErr);
    }
  }

  let lastDbErrorMsg: string | null = null;

  if (!candidateData) {
    const { data: insertedFull, error: errFull } = await supabase
      .from('candidates')
      .insert([payload])
      .select();

    if (insertedFull && insertedFull.length > 0) {
      candidateData = insertedFull[0];
    } else {
      lastDbErrorMsg = errFull?.message || null;
      console.warn('Full payload insert warning:', errFull?.message);

      delete payload.meta_feedback_status;
      const { data: insertedFallbackQ } = await supabase
        .from('candidates')
        .insert([payload])
        .select();

      if (insertedFallbackQ && insertedFallbackQ.length > 0) {
        candidateData = insertedFallbackQ[0];
      } else {
        // Fallback inserting core fields
        const fallbackPayload = {
          id: crypto.randomUUID(),
          name,
          email,
          phone: phone || null,
          role: screening.normalizedRole,
          residing_city: residingCity || 'Kochi',
          status: 'invited',
        };

        const { data: insertedFallback } = await supabase
          .from('candidates')
          .insert([fallbackPayload])
          .select();

        if (insertedFallback && insertedFallback.length > 0) {
          candidateData = insertedFallback[0];
        } else {
          const { data: retryCheck } = await supabase
            .from('candidates')
            .select('*')
            .eq('email', email)
            .limit(1);

          if (retryCheck && retryCheck.length > 0) {
            candidateData = retryCheck[0];
            isExisting = true;
          }
        }
      }
    }
  }

  // Do not generate fake non-UUID IDs if DB insert fails; surface the error instead
  if (!candidateData || !candidateData.id) {
    throw new Error(
      `Failed to save candidate "${email}" to Supabase database${lastDbErrorMsg ? `: ${lastDbErrorMsg}` : '.'}`
    );
  }

  // Race-condition safeguard: if two concurrent syncs inserted the same email milliseconds apart,
  // keep only the oldest canonical record and remove the duplicate immediately.
  if (!isExisting) {
    try {
      const { data: allForEmail } = await supabase
        .from('candidates')
        .select('*')
        .eq('email', email)
        .order('created_at', { ascending: true });

      if (allForEmail && allForEmail.length > 1) {
        const canonical = allForEmail[0];
        const duplicateIds = allForEmail
          .slice(1)
          .map((r: any) => r.id)
          .filter((id: string) => id && id !== canonical.id);

        if (duplicateIds.length > 0) {
          await supabase.from('candidates').delete().in('id', duplicateIds);
        }

        if (canonical.id !== candidateData.id) {
          candidateData = canonical;
          isExisting = true;
        }
      }
    } catch (dedupErr) {
      console.warn('Post-insert deduplication check warning:', dedupErr);
    }
  }

  const baseUrl = getAppBaseUrl(req);
  const uploadUrl = buildUploadUrl(baseUrl, {
    id: candidateData.id,
    name,
    email,
    role: screening.normalizedRole,
  });

  let emailDispatched = false;
  let whatsappDispatched = false;
  let whatsappResult: any = null;

  // Send invite ONLY once when a brand-new candidate is created and has not already been emailed or uploaded a CV
  const alreadyInvited =
    isExisting ||
    !!candidateData.questionnaire_data?.email_sent ||
    !!candidateData.questionnaire_data?.email_claim_token ||
    !!candidateData.resume_url;
  const needsInvite = !alreadyInvited;

  if (shouldSendInvites && needsInvite) {
    // Atomic claim: verify in DB and stamp email_claim_token BEFORE sending to prevent multi-instance duplicate emails
    let claimGranted = false;
    const claimToken = crypto.randomUUID();
    try {
      const { data: freshRow } = await supabase
        .from('candidates')
        .select('id, resume_url, questionnaire_data')
        .eq('id', candidateData.id)
        .single();

      const freshQ =
        freshRow?.questionnaire_data &&
        typeof freshRow.questionnaire_data === 'object' &&
        !Array.isArray(freshRow.questionnaire_data)
          ? freshRow.questionnaire_data
          : {};

      if (!freshRow?.resume_url && !freshQ.email_sent && !freshQ.email_claim_token) {
        await supabase
          .from('candidates')
          .update({
            questionnaire_data: {
              ...freshQ,
              email_sent: true,
              email_sent_at: new Date().toISOString(),
              email_sent_count: 1,
              last_email_action: 'invite',
              email_claim_token: claimToken,
            },
          })
          .eq('id', candidateData.id);

        const { data: verifyRow } = await supabase
          .from('candidates')
          .select('questionnaire_data')
          .eq('id', candidateData.id)
          .single();

        claimGranted = verifyRow?.questionnaire_data?.email_claim_token === claimToken;
      }
    } catch (claimErr) {
      console.warn('Email claim check warning:', claimErr);
    }

    if (claimGranted) {
      // A. Dispatch CV upload invite email
      const { subject: inviteSubject, html: htmlContent } = renderCvInviteOrReminderEmail({
        name,
        role: screening.normalizedRole,
        uploadUrl,
        isReminder: false,
      });

      const gmailUser = process.env.GMAIL_USER || 'resume.ai2026@gmail.com';
      const gmailPass = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');

      if (gmailUser && gmailPass) {
        try {
          await sendEmailWithRetry({
            from: `"BobaLive Hiring Team" <${gmailUser}>`,
            to: email,
            subject: inviteSubject,
            html: htmlContent,
          });
          emailDispatched = true;
        } catch (mailErr) {
          console.error('Nodemailer dispatch error:', mailErr);
        }
      } else {
        const resendApiKey = process.env.RESEND_API_KEY;
        if (resendApiKey) {
          const resend = new Resend(resendApiKey);
          const { error: resendError } = await resend.emails.send({
            from: 'onboarding@resend.dev',
            to: email,
            subject: inviteSubject,
            html: htmlContent,
          });
          if (!resendError) emailDispatched = true;
        }
      }

      // If email dispatch failed, release the claim so it doesn't falsely show as Sent
      if (!emailDispatched) {
        try {
          const { data: rollbackRow } = await supabase
            .from('candidates')
            .select('questionnaire_data')
            .eq('id', candidateData.id)
            .single();
          const rbQ = rollbackRow?.questionnaire_data || {};
          await supabase
            .from('candidates')
            .update({
              questionnaire_data: {
                ...rbQ,
                email_sent: false,
                email_sent_count: 0,
                email_claim_token: null,
              },
            })
            .eq('id', candidateData.id);
        } catch (_) {}
      }
    }

    // B. Dispatch WhatsApp resume upload invite if phone number is available
    if (phone) {
      try {
        whatsappResult = await sendWhatsAppMessage({
          name,
          phone,
          role: screening.normalizedRole,
          uploadUrl,
          type: 'invite',
        });
        whatsappDispatched = !!whatsappResult?.success;
      } catch (waErr) {
        console.error('WhatsApp dispatch error during lead process:', waErr);
      }
    }
  }

  return {
    candidateId: candidateData.id,
    name,
    email,
    phone: phone || null,
    role: screening.normalizedRole,
    isExisting,
    emailDispatched,
    whatsappDispatched,
    whatsappResult,
    normalizedRole: screening.normalizedRole,
    questionnaire: screening.questionnaire,
  };
}
