export type HeaderPair = [name: string, value: string];

export interface Config {
  port: number;
  dbFile: string;
  maxBodyBytes: number;
  maxRequestsPerBin: number;
  binTtlHours: number;
  trustProxy: boolean;
}

export interface Bin {
  id: string;
  createdAt: string;
  lastActivityAt: string;
  totalRequests: number;
  storedRequests: number;
}

export interface ResponseSettings {
  status: number;
  headers: HeaderPair[];
  body: string;
  delayMs: number;
}

export interface BinResponse extends ResponseSettings {
  updatedAt: string;
}

export interface RequestSummary {
  id: number;
  method: string;
  path: string;
  query: string;
  contentType: string | null;
  size: number;
  truncated: boolean;
  ip: string | null;
  receivedAt: string;
}

export interface StoredRequest extends RequestSummary {
  headers: HeaderPair[];
  body: Buffer;
}

export interface CapturedRequest {
  method: string;
  path: string;
  query: string;
  headers: HeaderPair[];
  contentType: string | null;
  body: Buffer | null;
  size: number;
  truncated: boolean;
  ip: string | null;
}

export type BodyPreview =
  | { encoding: 'none'; text: '' }
  | { encoding: 'utf8'; text: string }
  | { encoding: 'base64'; data: string };

export type LiveEvent =
  | { type: 'request'; data: RequestSummary }
  | { type: 'deleted'; data: { id: number } }
  | { type: 'cleared'; data: { deleted: number } }
  | { type: 'viewers'; data: { count: number } }
  | { type: 'response'; data: { response: BinResponse | null } };
