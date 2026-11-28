export function paymentError(message: string, status = 400) {
  return Object.assign(new Error(message), { status });
}
