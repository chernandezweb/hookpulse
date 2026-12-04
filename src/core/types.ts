export type SignatureStatus = 'verified' | 'invalid' | 'unsigned' | 'expired';

export interface Endpoint {
  id: string;
  slug: string;
  label: string;
  signingSecret: string;
  createdAt: string;
}

export interface ReplayAttempt {
  id: string;
  eventId: string;
  targetUrl: string;
  responseStatus: number | null;
  durationMs: number;
  responseSnippet: string;
  errorMessage: string | null;
  attemptedAt: string;
}

export interface WebhookEvent {
  id: string;
  endpointId: string;
  method: string;
  headers: Record<string, string>;
  queryParams: Record<string, string>;
  rawBody: string;
  contentType: string;
  signatureStatus: SignatureStatus;
  signatureReason: string | null;
  idempotencyKey: string | null;
  sourceIp: string | null;
  receivedAt: string;
  replays?: ReplayAttempt[];
}

export interface IngestInput {
  slug: string;
  method: string;
  headers: Record<string, string>;
  queryParams: Record<string, string>;
  rawBody: string;
  sourceIp?: string | null;
}

export interface IngestResult {
  event: WebhookEvent;
  deduplicated: boolean;
}

export interface WebhookStore {
  createEndpoint(endpoint: Endpoint): Promise<Endpoint>;
  findEndpointBySlug(slug: string): Promise<Endpoint | null>;
  saveEvent(event: WebhookEvent): Promise<{ event: WebhookEvent; deduplicated: boolean }>;
  findEventById(eventId: string): Promise<WebhookEvent | null>;
  listEventsByEndpoint(endpointId: string, limit?: number): Promise<WebhookEvent[]>;
  clearEventsByEndpoint(endpointId: string): Promise<number>;
  saveReplayAttempt(attempt: ReplayAttempt): Promise<ReplayAttempt>;
  listReplayAttempts(eventId: string): Promise<ReplayAttempt[]>;
  pruneOldEvents(endpointId: string, keepLatest: number): Promise<void>;
}
