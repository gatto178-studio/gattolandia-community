export async function responseData(response) {
  if (response.status === 204) return undefined;
  const body = await response.text();
  if (!body) return undefined;
  if (response.headers.get("content-type")?.includes("application/json")) {
    try { return JSON.parse(body); }
    catch { return { error: "Il servizio ha restituito una risposta non valida." }; }
  }
  return response.ok ? { message: body.slice(0, 100) } : { error: "Il servizio non ha completato la richiesta." };
}
