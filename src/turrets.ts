import axios from 'axios';
import { Transaction } from '@stellar/stellar-sdk';
import { TurretUploadResponse } from './types';

export interface TurretRetryOptions {
  /** Maximum number of retry attempts after the initial request (default: 3). */
  maxRetries?: number;
  /** Initial backoff delay in milliseconds (default: 200). */
  baseDelayMs?: number;
  /** Maximum backoff delay cap in milliseconds (default: 5000). */
  maxDelayMs?: number;
  /** Apply full randomized jitter to backoff delays (default: true). */
  jitter?: boolean;
}

const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EPIPE',
  'EAI_AGAIN',
  'ENOTFOUND',
  'ENETUNREACH',
  'EHOSTUNREACH',
]);

const RETRYABLE_HTTP_STATUSES = new Set([429, 502, 503, 504]);

/**
 * Determines whether an error from a Turret request is transient and safe to retry
 * (network errors without an HTTP response, or 503 / 502 / 504 / 429 statuses).
 */
export function isTransientTurretError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const err = error as {
    code?: unknown;
    response?: { status?: unknown };
    request?: unknown;
    isAxiosError?: unknown;
  };

  const status = typeof err.response?.status === 'number' ? err.response.status : undefined;
  if (status !== undefined) {
    return RETRYABLE_HTTP_STATUSES.has(status);
  }

  if (typeof err.code === 'string' && TRANSIENT_NETWORK_CODES.has(err.code)) {
    return true;
  }

  // Network-level Axios failure where no response was received
  if (err.isAxiosError === true || err.request !== undefined) {
    return true;
  }

  return false;
}

function computeBackoffMs(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  jitter: boolean
): number {
  const exp = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt));
  return jitter ? Math.floor(Math.random() * (exp + 1)) : exp;
}

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

export class TurretClient {
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly jitter: boolean;

  constructor(
    private turretUrl: string,
    private logger?: any,
    retryOptions: TurretRetryOptions = {}
  ) {
    this.maxRetries = Math.max(0, retryOptions.maxRetries ?? 3);
    this.baseDelayMs = Math.max(0, retryOptions.baseDelayMs ?? 200);
    this.maxDelayMs = Math.max(this.baseDelayMs, retryOptions.maxDelayMs ?? 5000);
    this.jitter = retryOptions.jitter ?? true;
  }

  /**
   * Uploads an automated transaction to the Stellar Turret (SEP-23) runner,
   * automatically retrying on transient network errors or 503 Service Unavailable.
   */
  public async uploadTransaction(
    tx: Transaction,
    signerSecret: string,
    runnerFields: { feeStroops: string; runTimeLimit: number }
  ): Promise<TurretUploadResponse> {
    const url = `${this.turretUrl}/tx`;
    const xdr = tx.toXDR();

    if (this.logger && typeof this.logger.info === 'function') {
      this.logger.info(`TurretClient: Uploading transaction XDR to ${url}`);
    }

    let lastError: any;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const response = await axios.post<TurretUploadResponse>(
          url,
          {
            tx_xdr: xdr,
            signer_secret: signerSecret,
            fee: runnerFields.feeStroops,
            time_limit: runnerFields.runTimeLimit,
          },
          {
            headers: {
              'Content-Type': 'application/json',
            },
          }
        );

        return response.data;
      } catch (error: any) {
        lastError = error;

        const canRetry = attempt < this.maxRetries && isTransientTurretError(error);
        if (!canRetry) {
          break;
        }

        const delayMs = computeBackoffMs(attempt, this.baseDelayMs, this.maxDelayMs, this.jitter);
        if (this.logger && typeof this.logger.warn === 'function') {
          this.logger.warn(
            `TurretClient: Transient error (${error.response?.status ?? error.code ?? error.message}); retrying attempt ${attempt + 1}/${this.maxRetries} in ${delayMs}ms`
          );
        }
        await sleep(delayMs);
      }
    }

    if (this.logger && typeof this.logger.error === 'function') {
      this.logger.error(`TurretClient: Failed to upload transaction: ${lastError?.message}`);
    }
    throw new Error(
      `Turret Request Failed: ${lastError?.response?.data?.error || lastError?.message}`
    );
  }
}
