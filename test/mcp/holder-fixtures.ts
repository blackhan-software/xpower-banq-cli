export function holder_row(
  address: string,
  quantity: bigint | string,
): Record<string, string> {
  return {
    TokenHolderAddress: address,
    TokenHolderQuantity: typeof quantity === "bigint"
      ? quantity.toString()
      : quantity,
  };
}

export function holder_response(
  result: unknown[],
  status = "1",
  message = "OK",
): Response {
  return new Response(JSON.stringify({ status, message, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}
