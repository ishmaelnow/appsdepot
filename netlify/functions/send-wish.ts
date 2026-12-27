import type { Handler } from '@netlify/functions'
import { Resend } from 'resend'
import { createServerSupabase, getRequestUserId, isSupabaseServerConfigured } from './_supabase'
import { sendEmailSafely } from './_email'
import { isValidWishBody } from './_wish-validation'

const resend = new Resend(process.env.RESEND_API_KEY)
const TO     = process.env.RESEND_TO_EMAIL   ?? 'ishmael@appsdepot.app'
const FROM   = process.env.RESEND_FROM_EMAIL ?? 'ishmael@appsdepot.app'

function escapeHtml(value: string | undefined) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' }
  }

  let body: unknown
  try {
    body = JSON.parse(event.body ?? '{}')
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON' }) }
  }

  if (!isValidWishBody(body)) {
    return { statusCode: 400, body: JSON.stringify({ error: 'Missing or invalid app wish fields' }) }
  }

  const { title, categoryName, description, targetUsers, features, inspiration, budgetRange, timeline, name, email, company } = body

  const filledFeatures = features.filter(Boolean)

  if (!isSupabaseServerConfigured) {
    return { statusCode: 500, body: JSON.stringify({ error: 'Supabase is not configured for server requests' }) }
  }

  const authHeader = event.headers.authorization ?? event.headers.Authorization
  let customerUserId: string | null
  try {
    customerUserId = await getRequestUserId(authHeader)
  } catch {
    return { statusCode: 401, body: JSON.stringify({ error: 'Invalid authorization token' }) }
  }
  const supabase = createServerSupabase(authHeader)
  if (!supabase) {
    return { statusCode: 500, body: JSON.stringify({ error: 'Supabase client could not be created' }) }
  }

  const { data: savedWish, error: wishError } = await supabase
    .from('app_wishes')
    .insert({
      customer_user_id: customerUserId,
      title: title.trim(),
      category_name: categoryName || null,
      description: description.trim(),
      target_users: targetUsers?.trim() || null,
      features: filledFeatures,
      inspiration: inspiration?.trim() || null,
      budget_range: budgetRange || null,
      timeline: timeline || null,
      name: name.trim(),
      email: email.trim().toLowerCase(),
      company: company?.trim() || null,
    })
    .select('id, wish_number')
    .single()

  if (wishError || !savedWish) {
    console.error('Supabase app wish insert error:', wishError)
    return { statusCode: 500, body: JSON.stringify({ error: 'Failed to save app wish' }) }
  }

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background:#f5f5f4;font-family:Inter,system-ui,sans-serif">
  <div style="max-width:600px;margin:32px auto;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #e7e5e4">

    <!-- Header -->
    <div style="background:#1c1917;padding:24px 32px;display:flex;align-items:center;gap:12px">
      <div style="background:#eab308;width:36px;height:36px;border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:18px">✨</div>
      <div>
        <div style="color:#fff;font-weight:900;font-size:18px;line-height:1">APPS <span style="color:#f97316">DEPOT</span></div>
        <div style="color:#a8a29e;font-size:12px;margin-top:2px">New App Wish</div>
      </div>
    </div>

    <!-- Yellow bar -->
    <div style="height:4px;background:#eab308"></div>

    <!-- Body -->
    <div style="padding:32px">
      <h1 style="margin:0 0 4px;font-size:22px;font-weight:900;color:#1c1917">✨ New App Wish ${escapeHtml(savedWish.wish_number)}</h1>
      <p style="margin:0 0 24px;color:#78716c;font-size:14px">Submitted ${new Date().toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short' })}</p>

      <!-- App title -->
      <div style="background:#fef9c3;border:1px solid #fde047;border-radius:12px;padding:16px 20px;margin-bottom:20px">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#854d0e;margin-bottom:6px">Wished App</div>
        <div style="font-size:20px;font-weight:900;color:#1c1917">${escapeHtml(title)}</div>
        ${categoryName ? `<div style="margin-top:6px;font-size:13px;color:#78716c">Category: ${escapeHtml(categoryName)}</div>` : ''}
      </div>

      <!-- Client info -->
      <div style="background:#fafaf9;border:1px solid #e7e5e4;border-radius:12px;padding:16px 20px;margin-bottom:20px">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#a8a29e;margin-bottom:10px">Submitted by</div>
        <div style="font-size:16px;font-weight:700;color:#1c1917">${escapeHtml(name)}${company ? ` — ${escapeHtml(company)}` : ''}</div>
        <a href="mailto:${escapeHtml(email)}" style="color:#f97316;font-size:14px;text-decoration:none">${escapeHtml(email)}</a>
      </div>

      <!-- Description -->
      <div style="margin-bottom:20px">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#a8a29e;margin-bottom:8px">Description</div>
        <div style="background:#fafaf9;border:1px solid #e7e5e4;border-radius:8px;padding:14px 16px;font-size:14px;color:#1c1917;line-height:1.6;white-space:pre-wrap">${escapeHtml(description)}</div>
      </div>

      ${targetUsers ? `
      <div style="margin-bottom:20px">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#a8a29e;margin-bottom:8px">Target Users</div>
        <div style="font-size:14px;color:#1c1917">${escapeHtml(targetUsers)}</div>
      </div>` : ''}

      ${filledFeatures.length > 0 ? `
      <div style="margin-bottom:20px">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#a8a29e;margin-bottom:8px">Key Features</div>
        <ul style="margin:0;padding-left:20px;">
          ${filledFeatures.map(f => `<li style="font-size:14px;color:#1c1917;margin-bottom:4px">${escapeHtml(f)}</li>`).join('')}
        </ul>
      </div>` : ''}

      ${inspiration ? `
      <div style="margin-bottom:20px">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#a8a29e;margin-bottom:8px">Inspired by</div>
        <div style="font-size:14px;color:#1c1917;font-style:italic">"${escapeHtml(inspiration)}"</div>
      </div>` : ''}

      <!-- Budget & Timeline -->
      ${budgetRange || timeline ? `
      <div style="display:flex;gap:12px;margin-bottom:24px">
        ${budgetRange ? `
        <div style="flex:1;background:#fef3c7;border:1px solid #fde68a;border-radius:8px;padding:14px 16px">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#92400e;margin-bottom:4px">Budget</div>
          <div style="font-size:14px;font-weight:700;color:#1c1917">${escapeHtml(budgetRange)}</div>
        </div>` : ''}
        ${timeline ? `
        <div style="flex:1;background:#e0f2fe;border:1px solid #bae6fd;border-radius:8px;padding:14px 16px">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#075985;margin-bottom:4px">Timeline</div>
          <div style="font-size:14px;font-weight:700;color:#1c1917">${escapeHtml(timeline)}</div>
        </div>` : ''}
      </div>` : ''}

      <!-- Reply CTA -->
      <a href="mailto:${escapeHtml(email)}?subject=Re: Your Apps Depot App Wish — ${encodeURIComponent(title)}"
        style="display:inline-block;background:#eab308;color:#1c1917;font-weight:700;font-size:14px;padding:12px 24px;border-radius:10px;text-decoration:none">
        Reply to ${escapeHtml(name.split(' ')[0])}
      </a>
    </div>

    <div style="border-top:1px solid #e7e5e4;padding:16px 32px;text-align:center;color:#a8a29e;font-size:12px">
      Apps Depot · ishmael@appsdepot.app · (469) 835-7520 · This email was triggered by an App Wish form submission.
    </div>
	  </div>
	</body>
	</html>`

  const customerHtml = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background:#f5f5f4;font-family:Inter,system-ui,sans-serif">
  <div style="max-width:600px;margin:32px auto;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #e7e5e4">
    <div style="background:#1c1917;padding:24px 32px">
      <div style="color:#fff;font-weight:900;font-size:18px;line-height:1">APPS <span style="color:#f97316">DEPOT</span></div>
      <div style="color:#a8a29e;font-size:12px;margin-top:4px">App Wish Received</div>
    </div>
    <div style="height:4px;background:#eab308"></div>
    <div style="padding:32px">
      <h1 style="margin:0 0 12px;font-size:22px;font-weight:900;color:#1c1917">We received your app wish</h1>
      <p style="margin:0 0 18px;color:#57534e;font-size:14px;line-height:1.6">Hi ${escapeHtml(name.split(' ')[0] || name)}, thanks for sharing your idea with Apps Depot. Our team will review it and reach out if we need more details.</p>

      <div style="background:#fef9c3;border:1px solid #fde047;border-radius:12px;padding:16px 20px;margin-bottom:20px">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#854d0e;margin-bottom:6px">Wish Number</div>
        <div style="font-size:20px;font-weight:900;color:#1c1917">${escapeHtml(savedWish.wish_number)}</div>
      </div>

      <div style="background:#fafaf9;border:1px solid #e7e5e4;border-radius:12px;padding:16px 20px;margin-bottom:20px">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#a8a29e;margin-bottom:8px">Your App Wish</div>
        <div style="font-size:16px;font-weight:800;color:#1c1917;margin-bottom:8px">${escapeHtml(title)}</div>
        <div style="font-size:14px;color:#57534e;line-height:1.6;white-space:pre-wrap">${escapeHtml(description)}</div>
      </div>

      <p style="margin:0;color:#78716c;font-size:13px;line-height:1.6">You can reply to this email if you want to add context or clarify anything about the idea.</p>
    </div>
    <div style="border-top:1px solid #e7e5e4;padding:16px 32px;text-align:center;color:#a8a29e;font-size:12px">
      Apps Depot · ishmael@appsdepot.app · (469) 835-7520
    </div>
  </div>
</body>
</html>`

  try {
    const staffNotificationSent = await sendEmailSafely('App wish staff notification', () => resend.emails.send({
      from:    FROM,
      to:      TO,
      replyTo: email,
      subject: `✨ ${savedWish.wish_number} — App Wish: "${title}" from ${name}${company ? ` (${company})` : ''}`,
      html,
    }))

    const customerNotificationSent = await sendEmailSafely('App wish customer confirmation', () => resend.emails.send({
      from:    FROM,
      to:      email,
      replyTo: TO,
      subject: `We received your Apps Depot app wish ${savedWish.wish_number}`,
      html:    customerHtml,
    }))

    return {
      statusCode: 200,
      body: JSON.stringify({
        success: true,
        wishNumber: savedWish.wish_number,
        notificationWarning: !staffNotificationSent || !customerNotificationSent,
      }),
    }
  } catch (err) {
    console.error('Resend error:', err)
    return {
      statusCode: 200,
      body: JSON.stringify({
        success: true,
        wishNumber: savedWish.wish_number,
        notificationWarning: true,
      }),
    }
  }
}
