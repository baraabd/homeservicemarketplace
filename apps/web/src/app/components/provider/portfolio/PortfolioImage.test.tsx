import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../../lib/api';
import { LanguageProvider } from '../../../i18n/LanguageContext';
import { PortfolioImage } from './PortfolioImage';

const resource = '/v1/me/provider/portfolio/photo/media';
let mock: MockAdapter;
beforeEach(() => {
  mock = new MockAdapter(api);
  window.localStorage.setItem('hsm.lang', 'en');
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = vi.fn(() => 'blob:portfolio-test');
      static revokeObjectURL = vi.fn();
    },
  );
});
afterEach(() => {
  mock.restore();
  vi.unstubAllGlobals();
});

function image(available?: boolean) {
  return (
    <LanguageProvider>
      <PortfolioImage src={resource} alt="Work photo" available={available} />
    </LanguageProvider>
  );
}

describe('owner portfolio preview recovery', () => {
  it('shows known unavailable media without making a guaranteed failing media request', async () => {
    render(image(false));
    expect(screen.getByText('Image unavailable')).toBeInTheDocument();
    expect(mock.history.get).toHaveLength(0);
  });

  it('shows unavailable on a read failure and can display a recovered image after availability refresh', async () => {
    mock.onGet(resource).replyOnce(404, {});
    mock.onGet(resource).reply(200, new Blob(['image'], { type: 'image/png' }));
    const view = render(image());
    await screen.findByText('Image unavailable');
    view.rerender(image(false));
    expect(mock.history.get).toHaveLength(1);
    view.rerender(image(true));
    await waitFor(() =>
      expect(screen.getByRole('img', { name: 'Work photo' })).toHaveAttribute(
        'src',
        'blob:portfolio-test',
      ),
    );
    view.unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:portfolio-test');
  });

  it('rejects a successful JSON or empty response instead of claiming an image loaded', async () => {
    mock.onGet(resource).reply(200, new Blob(['{}'], { type: 'application/json' }));
    render(image());
    await screen.findByText('Image unavailable');
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});
