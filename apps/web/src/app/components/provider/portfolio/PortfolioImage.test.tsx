import { useCallback, useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../../lib/api';
import { observeHandledFailures } from '../../../../lib/technical/technical-handled';
import { clearAuthSession } from '../../../../lib/auth-session-reset';
import { PortfolioImage } from './PortfolioImage';
import { PORTFOLIO_COPY, type Lang } from './portfolio-copy';

const resource = '/v1/me/provider/portfolio/item-1/media';
const photo = new Blob(['image bytes'], { type: 'image/png' });
const observe = vi.fn();
let detach: () => void;
let mock: MockAdapter;
let client: QueryClient;
let createUrl: ReturnType<typeof vi.fn>;
let revokeUrl: ReturnType<typeof vi.fn>;

function Gallery({ locale = 'en', available }: { locale?: Lang; available?: boolean }) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const reportFailure = useCallback(() => setFailed(true), []);
  return (
    <>
      <button type="button" aria-label="Reorder photo">
        <PortfolioImage
          src={resource}
          alt="Kitchen"
          locale={locale}
          available={available}
          retryKey={attempt}
          onReadError={reportFailure}
        />
      </button>
      {failed ? (
        <button
          type="button"
          onClick={() => {
            setFailed(false);
            setAttempt((value) => value + 1);
          }}
        >
          {PORTFOLIO_COPY[locale].retryImages}
        </button>
      ) : null}
    </>
  );
}

function show(locale: Lang = 'en') {
  return render(
    <QueryClientProvider client={client}>
      <Gallery locale={locale} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  detach = observeHandledFailures(observe);
  mock = new MockAdapter(api);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  createUrl = vi.fn(() => 'blob:portfolio-preview');
  revokeUrl = vi.fn();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = createUrl;
      static revokeObjectURL = revokeUrl;
    },
  );
});

afterEach(() => {
  detach();
  observe.mockClear();
  mock.restore();
  client.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('portfolio image recovery', () => {
  it.each(['en', 'ar'] as const)(
    'honors a server-reported missing photo in %s without fetching, and allows explicit recovery',
    async (locale) => {
      mock.onGet(resource).reply(200, photo);
      render(
        <QueryClientProvider client={client}>
          <Gallery locale={locale} available={false} />
        </QueryClientProvider>,
      );
      await screen.findByText(PORTFOLIO_COPY[locale].imageUnavailable);
      const retry = await screen.findByRole('button', {
        name: PORTFOLIO_COPY[locale].retryImages,
      });
      expect(mock.history.get).toHaveLength(0);
      expect(createUrl).not.toHaveBeenCalled();
      fireEvent.click(retry);
      expect(await screen.findByAltText('Kitchen')).toHaveAttribute(
        'src',
        'blob:portfolio-preview',
      );
      expect(mock.history.get).toHaveLength(1);
      expect(screen.getByAltText('Kitchen')).not.toHaveAttribute('available');
    },
  );

  it('rechecks when refreshed metadata reports a previously missing photo as available', async () => {
    mock.onGet(resource).reply(200, photo);
    const tile = (available: boolean) => (
      <QueryClientProvider client={client}>
        <PortfolioImage src={resource} alt="Kitchen" available={available} />
      </QueryClientProvider>
    );
    const view = render(tile(false));
    await screen.findByText(PORTFOLIO_COPY.en.imageUnavailable);
    expect(mock.history.get).toHaveLength(0);
    view.rerender(tile(true));
    await screen.findByAltText('Kitchen');
    expect(mock.history.get).toHaveLength(1);
    view.rerender(tile(false));
    await screen.findByText(PORTFOLIO_COPY.en.imageUnavailable);
    expect(screen.queryByAltText('Kitchen')).not.toBeInTheDocument();
    expect(revokeUrl).toHaveBeenCalledWith('blob:portfolio-preview');
    expect(mock.history.get).toHaveLength(1);
  });

  it('does not treat a retained retry counter as permission to fetch a server-reported missing photo on remount', async () => {
    mock.onGet(resource).reply(200, photo);
    const tile = (retryKey: number) => (
      <QueryClientProvider client={client}>
        <PortfolioImage src={resource} alt="Kitchen" available={false} retryKey={retryKey} />
      </QueryClientProvider>
    );
    const first = render(tile(0));
    await screen.findByText(PORTFOLIO_COPY.en.imageUnavailable);
    first.rerender(tile(1));
    await screen.findByAltText('Kitchen');
    first.unmount();
    render(tile(1));
    await screen.findByText(PORTFOLIO_COPY.en.imageUnavailable);
    expect(mock.history.get).toHaveLength(1);
  });

  it.each(['en', 'ar'] as const)(
    'keeps compact %s failure copy accessible and reserves cover space only on placeholders',
    async (locale) => {
      mock.onGet(resource).reply(404);
      const tile = (retryKey: number) => (
        <QueryClientProvider client={client}>
          <PortfolioImage
            src={resource}
            alt="Kitchen"
            locale={locale}
            compact
            reserveCaption
            retryKey={retryKey}
            className="h-full w-full object-cover"
          />
        </QueryClientProvider>
      );
      const view = render(tile(0));
      expect(screen.getByText(PORTFOLIO_COPY[locale].imageLoadingShort)).toHaveClass('pb-8');
      const unavailable = await screen.findByRole('img', {
        name: `Kitchen: ${PORTFOLIO_COPY[locale].imageUnavailable}`,
      });
      expect(unavailable).toHaveTextContent(PORTFOLIO_COPY[locale].imageUnavailableShort);
      expect(unavailable).toHaveClass('pb-8');

      mock.onGet(resource).reply(503);
      view.rerender(tile(1));
      const failed = await screen.findByRole('img', {
        name: `Kitchen: ${PORTFOLIO_COPY[locale].imageLoadFailed}`,
      });
      expect(failed).toHaveTextContent(PORTFOLIO_COPY[locale].imageLoadFailedShort);
      expect(failed).toHaveClass('pb-8');

      mock.onGet(resource).reply(200, photo);
      view.rerender(tile(2));
      const restored = await screen.findByAltText('Kitchen');
      expect(restored.tagName).toBe('IMG');
      expect(restored).toHaveAttribute('class', 'h-full w-full object-cover');
      expect(restored).not.toHaveAttribute('compact');
      expect(restored).not.toHaveAttribute('reserveCaption');
    },
  );

  it.each(['en', 'ar'] as const)(
    'shows a real missing-image state in %s, with retry outside its reorder button',
    async (locale) => {
      mock.onGet(resource).reply(404);
      const view = show(locale);
      expect(await screen.findByText(PORTFOLIO_COPY[locale].imageUnavailable)).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: PORTFOLIO_COPY[locale].retryImages }),
      ).toBeInTheDocument();
      expect(view.container.querySelector('button button')).toBeNull();
      expect(createUrl).not.toHaveBeenCalled();
    },
  );

  it('does not request a known missing image again when navigating away and back', async () => {
    mock.onGet(resource).reply(404);
    const first = show();
    await screen.findByText(PORTFOLIO_COPY.en.imageUnavailable);
    first.unmount();
    show();
    await screen.findByText(PORTFOLIO_COPY.en.imageUnavailable);
    expect(mock.history.get).toHaveLength(1);
  });

  it('lets an explicit retry restore a missing photo immediately', async () => {
    mock.onGet(resource).reply(404);
    show();
    await screen.findByText(PORTFOLIO_COPY.en.imageUnavailable);
    mock.onGet(resource).reply(200, photo);
    fireEvent.click(screen.getByRole('button', { name: PORTFOLIO_COPY.en.retryImages }));
    expect(await screen.findByAltText('Kitchen')).toHaveAttribute('src', 'blob:portfolio-preview');
    expect(mock.history.get).toHaveLength(2);
  });

  it('honors a fresh missing verdict on remount after a previous explicit retry', async () => {
    mock.onGet(resource).reply(404);
    const tile = (retryKey: number) => (
      <QueryClientProvider client={client}>
        <PortfolioImage src={resource} alt="Kitchen" retryKey={retryKey} />
      </QueryClientProvider>
    );
    const first = render(tile(0));
    await screen.findByText(PORTFOLIO_COPY.en.imageUnavailable);
    first.rerender(tile(1));
    await screen.findByText(PORTFOLIO_COPY.en.imageUnavailable);
    expect(mock.history.get).toHaveLength(2);
    first.unmount();

    // The onboarding task keeps its counter when the profile part temporarily
    // replaces the portfolio part. Returning is not another reload click.
    const returned = render(tile(1));
    await screen.findByText(PORTFOLIO_COPY.en.imageUnavailable);
    expect(mock.history.get).toHaveLength(2);
    mock.onGet(resource).reply(200, photo);
    returned.rerender(tile(2));
    await screen.findByAltText('Kitchen');
    expect(mock.history.get).toHaveLength(3);
  });

  it('rechecks after the short missing-image lifetime expires', async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    mock.onGet(resource).reply(404);
    const first = show();
    await screen.findByText(PORTFOLIO_COPY.en.imageUnavailable);
    first.unmount();
    clock.mockReturnValue(now + 31_000);
    mock.onGet(resource).reply(200, photo);
    show();
    await screen.findByAltText('Kitchen');
    expect(mock.history.get).toHaveLength(2);
  });

  it('does not retain an outage as a missing-image verdict', async () => {
    mock.onGet(resource).reply(503);
    const first = show();
    await screen.findByText(PORTFOLIO_COPY.en.imageLoadFailed);
    first.unmount();
    mock.onGet(resource).reply(200, photo);
    show();
    await screen.findByAltText('Kitchen');
    expect(mock.history.get).toHaveLength(2);
    expect(observe).not.toHaveBeenCalled();
  });

  it('removes missing-image metadata with the existing authentication session reset', async () => {
    mock.onGet(resource).reply(404);
    const first = show();
    await screen.findByText(PORTFOLIO_COPY.en.imageUnavailable);
    first.unmount();
    await clearAuthSession(client);
    mock.onGet(resource).reply(200, photo);
    show();
    await screen.findByAltText('Kitchen');
    expect(mock.history.get).toHaveLength(2);
  });

  it('revokes private bytes on unmount and authorizes a fresh read on the next mount', async () => {
    mock.onGet(resource).reply(200, photo);
    const first = show();
    await screen.findByAltText('Kitchen');
    expect(client.getQueryCache().getAll()).toHaveLength(0);
    first.unmount();
    expect(revokeUrl).toHaveBeenCalledWith('blob:portfolio-preview');
    show();
    await screen.findByAltText('Kitchen');
    expect(mock.history.get).toHaveLength(2);
  });

  it('drops the private image immediately when the session expires', async () => {
    mock.onGet(resource).reply(200, photo);
    show();
    await screen.findByAltText('Kitchen');
    act(() => window.dispatchEvent(new Event('auth:session-expired')));
    await screen.findByText(PORTFOLIO_COPY.en.imageLoadFailed);
    expect(screen.queryByAltText('Kitchen')).not.toBeInTheDocument();
    expect(revokeUrl).toHaveBeenCalledWith('blob:portfolio-preview');
  });

  it.each(['invalid body', 'object URL', 'decode'])(
    'reports a private preview %s failure without exposing the photo or inhibiting retry',
    async (stage) => {
      const invalid = new Blob(['private'], { type: 'text/html' });
      mock
        .onGet(resource)
        .replyOnce(200, stage === 'invalid body' ? invalid : photo)
        .onGet(resource)
        .reply(200, photo);
      if (stage === 'object URL')
        createUrl.mockImplementationOnce(() => {
          throw new TypeError('private');
        });
      show();
      if (stage === 'decode') fireEvent.error(await screen.findByAltText('Kitchen'));
      await screen.findByText(PORTFOLIO_COPY.en.imageLoadFailed);
      if (stage === 'invalid body') expect(createUrl).not.toHaveBeenCalled();
      expect(observe).toHaveBeenCalledOnce();
      expect(observe).toHaveBeenCalledWith(
        expect.objectContaining({
          route: '/v1/me/provider/portfolio/:id/media',
          code: 'CLIENT_RUNTIME_ERROR',
          operation: 'asset_load',
        }),
        expect.objectContaining({ errorType: stage === 'object URL' ? 'TypeError' : 'Error' }),
      );
      expect(JSON.stringify(observe.mock.calls)).not.toMatch(
        /item-1|blob:|private|Kitchen|image bytes/,
      );
      fireEvent.click(screen.getByRole('button', { name: PORTFOLIO_COPY.en.retryImages }));
      expect(await screen.findByAltText('Kitchen')).toHaveAttribute(
        'src',
        'blob:portfolio-preview',
      );
      expect(observe).toHaveBeenCalledOnce();
    },
  );

  it('does not retain late image bytes after navigation', async () => {
    let finish!: (value: [number, Blob]) => void;
    mock.onGet(resource).reply(
      () =>
        new Promise<[number, Blob]>((resolve) => {
          finish = resolve;
        }),
    );
    const view = show();
    await waitFor(() => expect(mock.history.get).toHaveLength(1));
    view.unmount();
    await act(async () => {
      finish([200, photo]);
    });
    expect(createUrl).not.toHaveBeenCalled();
    expect(observe).not.toHaveBeenCalled();
  });
});
