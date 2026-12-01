/**
 * Error thrown when a Safe API request fails, or when a service answers with
 * a record that does not match the request.
 */
export class SafeApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode?: number,
    public readonly response?: unknown,
    /** False for a failure that a retry cannot fix, such as an exhausted quota. */
    public readonly retryable: boolean = true
  ) {
    super(message)
    this.name = 'SafeApiError'
  }
}
