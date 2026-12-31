import { NotFoundError, ValidationError } from '../http/errors.ts';
import type { LiveHub } from '../live/liveHub.ts';
import type { BinRepository } from '../repositories/binRepository.ts';
import type { RequestRepository } from '../repositories/requestRepository.ts';
import type { ResponseRepository } from '../repositories/responseRepository.ts';
import type { Bin, BinResponse, BodyPreview, CapturedRequest, Config, RequestSummary, StoredRequest } from '../types.ts';
import { describeBody } from '../utils/bodyPreview.ts';
import { createBinId, isBinId } from '../utils/ids.ts';
import { parseResponseSettings, RESPONSE_LIMITS } from './responseRules.ts';

const MAX_PAGE = 100;

export interface BinDetails extends Bin {
  viewers: number;
  response: BinResponse | null;
  limits: {
    maxBodyBytes: number;
    maxRequests: number;
    ttlHours: number;
    response: typeof RESPONSE_LIMITS;
  };
}

export type RequestDetails = Omit<StoredRequest, 'body'> & { body: BodyPreview };

export class BinService {
  #bins: BinRepository;
  #requests: RequestRepository;
  #responses: ResponseRepository;
  #live: LiveHub;
  #config: Config;

  constructor(bins: BinRepository, requests: RequestRepository, responses: ResponseRepository, live: LiveHub, config: Config) {
    this.#bins = bins;
    this.#requests = requests;
    this.#responses = responses;
    this.#live = live;
    this.#config = config;
  }

  createBin(): Bin {
    return this.#bins.create(createBinId());
  }

  getBin(id: string): BinDetails {
    const bin = isBinId(id) ? this.#bins.findById(id) : null;
    if (!bin) throw new NotFoundError('Bin');
    return {
      ...bin,
      viewers: this.#live.viewers(bin.id),
      response: this.#responses.find(bin.id),
      limits: {
        maxBodyBytes: this.#config.maxBodyBytes,
        maxRequests: this.#config.maxRequestsPerBin,
        ttlHours: this.#config.binTtlHours,
        response: RESPONSE_LIMITS,
      },
    };
  }

  ensureBin(id: string): void {
    if (!isBinId(id) || !this.#bins.exists(id)) throw new NotFoundError('Bin');
  }

  capture(binId: string, request: CapturedRequest): RequestSummary {
    this.ensureBin(binId);
    const summary = this.#requests.add(binId, request, { keep: this.#config.maxRequestsPerBin });
    this.#live.publish(binId, { type: 'request', data: summary });
    return summary;
  }

  responseFor(binId: string): BinResponse | null {
    return this.#responses.find(binId);
  }

  setResponse(binId: string, input: unknown): BinResponse {
    this.ensureBin(binId);
    const response = this.#responses.save(binId, parseResponseSettings(input));
    this.#live.publish(binId, { type: 'response', data: { response } });
    return response;
  }

  resetResponse(binId: string): void {
    this.ensureBin(binId);
    if (this.#responses.remove(binId)) this.#live.publish(binId, { type: 'response', data: { response: null } });
  }

  listRequests(binId: string, query: URLSearchParams): RequestSummary[] {
    this.ensureBin(binId);
    const limit = Math.min(MAX_PAGE, Math.max(1, Number.parseInt(query.get('limit') ?? '', 10) || 50));
    const before = Number.parseInt(query.get('before') ?? '', 10) || undefined;
    return this.#requests.list(binId, { before, limit });
  }

  missedSince(binId: string, lastId: number): RequestSummary[] {
    return this.#requests.listAfter(binId, lastId);
  }

  getRequest(binId: string, requestId: string): RequestDetails {
    const { body, ...rest } = this.#findRequest(binId, requestId);
    return { ...rest, body: describeBody(body, rest.contentType) };
  }

  getRawBody(binId: string, requestId: string): Buffer {
    return this.#findRequest(binId, requestId).body;
  }

  deleteRequest(binId: string, requestId: string): void {
    const request = this.#findRequest(binId, requestId);
    this.#requests.delete(binId, request.id);
    this.#live.publish(binId, { type: 'deleted', data: { id: request.id } });
  }

  clearRequests(binId: string): number {
    this.ensureBin(binId);
    const deleted = this.#requests.clear(binId);
    this.#live.publish(binId, { type: 'cleared', data: { deleted } });
    return deleted;
  }

  removeExpiredBins(now = Date.now()): number {
    const cutoff = new Date(now - this.#config.binTtlHours * 3_600_000).toISOString();
    return this.#bins.deleteInactiveSince(cutoff);
  }

  #findRequest(binId: string, requestId: string): StoredRequest {
    this.ensureBin(binId);
    const id = Number(requestId);
    if (!Number.isInteger(id) || id < 1) {
      throw new ValidationError([{ field: 'requestId', message: 'requestId must be a positive integer' }]);
    }
    const request = this.#requests.findById(binId, id);
    if (!request) throw new NotFoundError('Request');
    return request;
  }
}
