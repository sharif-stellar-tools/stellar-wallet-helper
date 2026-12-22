import axios from 'axios';
import { Transaction } from '@stellar/stellar-sdk';
import { TurretClient, isTransientTurretError } from '../src/turrets';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('TurretClient retry mechanism', () => {
  const mockTx = {
    toXDR: () => 'AAAA_MOCK_XDR',
  } as unknown as Transaction;

  const runnerFields = { feeStroops: '1000', runTimeLimit: 30 };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('succeeds on the first attempt without retrying', async () => {
    mockedAxios.post.mockResolvedValueOnce({
      data: { hash: 'tx-hash-1', status: 'ok' },
    });

    const client = new TurretClient('https://turret.example.com', undefined, {
      baseDelayMs: 1,
      jitter: false,
    });
    const res = await client.uploadTransaction(mockTx, 'SSECRET', runnerFields);

    expect(res).toEqual({ hash: 'tx-hash-1', status: 'ok' });
    expect(mockedAxios.post).toHaveBeenCalledTimes(1);
  });

  it('retries on 503 Service Unavailable and succeeds on a subsequent attempt', async () => {
    const err503 = Object.assign(new Error('Service Unavailable'), {
      isAxiosError: true,
      response: { status: 503, data: { error: 'busy' } },
    });

    mockedAxios.post
      .mockRejectedValueOnce(err503)
      .mockRejectedValueOnce(err503)
      .mockResolvedValueOnce({ data: { hash: 'tx-hash-ok', status: 'ok' } });

    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const client = new TurretClient('https://turret.example.com', logger, {
      maxRetries: 3,
      baseDelayMs: 1,
      jitter: false,
    });

    const res = await client.uploadTransaction(mockTx, 'SSECRET', runnerFields);

    expect(res).toEqual({ hash: 'tx-hash-ok', status: 'ok' });
    expect(mockedAxios.post).toHaveBeenCalledTimes(3);
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it('retries on transient network errors without an HTTP response', async () => {
    const netErr = Object.assign(new Error('socket hang up'), {
      code: 'ECONNRESET',
      isAxiosError: true,
    });

    mockedAxios.post
      .mockRejectedValueOnce(netErr)
      .mockResolvedValueOnce({ data: { hash: 'tx-hash-net', status: 'ok' } });

    const client = new TurretClient('https://turret.example.com', undefined, {
      maxRetries: 2,
      baseDelayMs: 1,
      jitter: false,
    });

    const res = await client.uploadTransaction(mockTx, 'SSECRET', runnerFields);

    expect(res).toEqual({ hash: 'tx-hash-net', status: 'ok' });
    expect(mockedAxios.post).toHaveBeenCalledTimes(2);
  });

  it('does not retry on non-transient 400 Bad Request errors', async () => {
    const err400 = Object.assign(new Error('Bad Request'), {
      isAxiosError: true,
      response: { status: 400, data: { error: 'Invalid XDR' } },
    });

    mockedAxios.post.mockRejectedValueOnce(err400);

    const client = new TurretClient('https://turret.example.com', undefined, {
      maxRetries: 3,
      baseDelayMs: 1,
      jitter: false,
    });

    await expect(client.uploadTransaction(mockTx, 'SSECRET', runnerFields)).rejects.toThrow(
      'Turret Request Failed: Invalid XDR'
    );
    expect(mockedAxios.post).toHaveBeenCalledTimes(1);
  });

  it('throws after exhausting maxRetries on persistent 503 responses', async () => {
    const err503 = Object.assign(new Error('Service Unavailable'), {
      isAxiosError: true,
      response: { status: 503, data: { error: 'Overloaded' } },
    });

    mockedAxios.post.mockRejectedValue(err503);

    const client = new TurretClient('https://turret.example.com', undefined, {
      maxRetries: 2,
      baseDelayMs: 1,
      jitter: false,
    });

    await expect(client.uploadTransaction(mockTx, 'SSECRET', runnerFields)).rejects.toThrow(
      'Turret Request Failed: Overloaded'
    );
    expect(mockedAxios.post).toHaveBeenCalledTimes(3);
  });

  it('isTransientTurretError classifies transient vs non-transient errors accurately', () => {
    expect(isTransientTurretError({ response: { status: 503 } })).toBe(true);
    expect(isTransientTurretError({ response: { status: 502 } })).toBe(true);
    expect(isTransientTurretError({ response: { status: 429 } })).toBe(true);
    expect(isTransientTurretError({ code: 'ETIMEDOUT' })).toBe(true);
    expect(isTransientTurretError({ isAxiosError: true })).toBe(true);
    expect(isTransientTurretError({ response: { status: 400 } })).toBe(false);
    expect(isTransientTurretError({ response: { status: 401 } })).toBe(false);
    expect(isTransientTurretError(null)).toBe(false);
  });
});
