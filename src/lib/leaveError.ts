/** A leave action refused for a reason the user should see, with its HTTP status. */
export class LeaveError extends Error {
  constructor(message: string, readonly status: number = 400) {
    super(message);
    this.name = 'LeaveError';
  }
}
