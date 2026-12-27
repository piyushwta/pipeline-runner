/** A failure that trying again cannot fix, such as a declined card. It uses up no retries. */
export class PermanentError extends Error {}
