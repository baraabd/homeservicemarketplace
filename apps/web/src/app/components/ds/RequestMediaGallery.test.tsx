import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { LanguageProvider } from '../../i18n/LanguageContext';
import { RequestMediaGallery } from './RequestMediaGallery';

describe('RequestMediaGallery', () => {
  it('renders nothing when there is no media', () => {
    const { container } = render(<RequestMediaGallery urls={[]} testId="gallery" />);
    expect(container.firstChild).toBeNull();
    const { container: c2 } = render(<RequestMediaGallery urls={null} testId="gallery" />);
    expect(c2.firstChild).toBeNull();
  });

  it('renders one image thumbnail for a single absolute URL', () => {
    render(<RequestMediaGallery urls={['https://cdn.example.com/a.jpg']} testId="gallery" />);
    const imgs = screen.getAllByTestId('media-thumb-img');
    expect(imgs).toHaveLength(1);
    expect(imgs[0]).toHaveAttribute('src', 'https://cdn.example.com/a.jpg');
  });

  it('renders a thumbnail per URL for multiple images', () => {
    render(
      <RequestMediaGallery
        urls={[
          'https://cdn.example.com/a.jpg',
          'https://cdn.example.com/b.jpg',
          'https://cdn.example.com/c.jpg',
        ]}
        testId="gallery"
      />,
    );
    expect(screen.getAllByTestId('media-thumb-img')).toHaveLength(3);
  });

  it('renders a placeholder (not a broken image) when an image fails to load', () => {
    render(<RequestMediaGallery urls={['https://cdn.example.com/missing.jpg']} testId="gallery" />);
    const img = screen.getByTestId('media-thumb-img');
    fireEvent.error(img);
    expect(screen.queryByTestId('media-thumb-img')).toBeNull();
    expect(screen.getByTestId('media-thumb-fallback')).toBeInTheDocument();
  });

  it('retries without changing the URL, opens a full preview and returns to the thumbnail', async () => {
    const url = '/v1/media/files/requests/r/example.jpg?opaque=abc';
    render(<RequestMediaGallery urls={[url]} />);
    const src = screen.getByTestId('media-thumb-img').getAttribute('src');
    fireEvent.error(screen.getByTestId('media-thumb-img'));
    fireEvent.click(screen.getByRole('button', { name: /Could not load Photo 1 of 1. Retry/ }));
    const image = screen.getByTestId('media-thumb-img');
    expect(image).toHaveAttribute('src', src);
    fireEvent.load(image);
    fireEvent.click(screen.getByRole('button', { name: 'Open Photo 1 of 1' }));
    expect(await screen.findByRole('dialog', { name: 'Photo 1 of 1' })).toBeInTheDocument();
    expect(screen.getByTestId('media-preview-img')).toHaveAttribute('src', src);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('media-preview-img')).not.toBeInTheDocument();
  });

  it('opens a playable video with Arabic controls and a bounded retry for an unavailable preview', async () => {
    localStorage.setItem('hsm.lang', 'ar');
    try {
      render(
        <LanguageProvider>
          <RequestMediaGallery urls={['/v1/media/files/requests/demo.mp4']} />
        </LanguageProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'عرض فيديو 1 من 1' }));
      expect(await screen.findByRole('dialog')).toHaveAttribute('dir', 'rtl');
      const video = screen.getByTestId('media-preview-video');
      expect(video).toHaveProperty('controls', true);
      fireEvent.error(video);
      fireEvent.click(screen.getByRole('button', { name: /إعادة المحاولة/ }));
      expect(screen.getByTestId('media-preview-video')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }));
    } finally {
      localStorage.removeItem('hsm.lang');
    }
  });

  it('renders a <video> element for video extensions', () => {
    render(<RequestMediaGallery urls={['https://cdn.example.com/clip.mp4']} testId="gallery" />);
    expect(screen.getByTestId('media-thumb-video')).toBeInTheDocument();
  });

  it('filters out empty/invalid URLs', () => {
    render(
      <RequestMediaGallery urls={['', '   ', 'https://cdn.example.com/a.jpg']} testId="gallery" />,
    );
    expect(screen.getAllByTestId('media-thumb-img')).toHaveLength(1);
  });
});
