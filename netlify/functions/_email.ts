interface ResendSendResult {
  data: { id: string } | null
  error: { message: string } | null
}

/** Return Resend acceptance without making a saved intake retryable. */
export async function sendEmailSafely(
  label: string,
  send: () => Promise<ResendSendResult>,
): Promise<boolean> {
  try {
    const result = await send()
    if (result.error) {
      console.error(`${label} was rejected by Resend:`, result.error.message)
      return false
    }
    if (!result.data?.id) {
      console.error(`${label} returned no email ID from Resend.`)
      return false
    }
    return true
  } catch (error) {
    console.error(
      `${label} could not reach Resend:`,
      error instanceof Error ? error.message : 'Unknown error',
    )
    return false
  }
}
