import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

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

describe('request photo preview', () => {
  const first = 'https://cdn.example.com/a.jpg';
  const second = 'https://cdn.example.com/b.jpg';

  it('opens the selected photo, skips video, wraps and returns focus to the opener', async () => {
    render(
      <RequestMediaGallery
        urls={[first, 'https://cdn.example.com/clip.mp4?token=sample', second]}
        previewLang="en"
      />,
    );
    const opener = screen.getByRole('button', { name: 'Open photo 2 of 2' });
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Request photos' });
    const viewer = within(dialog);
    expect(viewer.getByRole('img')).toHaveAttribute('src', second);
    fireEvent.click(viewer.getByRole('button', { name: 'Next photo' }));
    expect(viewer.getByRole('img')).toHaveAttribute('src', first);
    fireEvent.click(viewer.getByRole('button', { name: 'Previous photo' }));
    expect(viewer.getByRole('img')).toHaveAttribute('src', second);
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    expect(viewer.getByRole('img')).toHaveAttribute('src', first);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(opener).toHaveFocus());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('mirrors movement in Arabic, reserves zoomed gestures for panning and resets on navigation', () => {
    const third = 'https://cdn.example.com/c.jpg';
    render(<RequestMediaGallery urls={[first, second, third]} previewLang="ar" />);
    fireEvent.click(screen.getByRole('button', { name: 'تكبير الصورة 1 من 3' }));
    const dialog = screen.getByRole('dialog', { name: 'صور الطلب' });
    expect(dialog).toHaveAttribute('dir', 'rtl');
    const viewer = within(dialog);
    const swipeRight = () => {
      const area = viewer.getByRole('region');
      const touches = [{ clientX: 20, clientY: 10 }];
      fireEvent.touchStart(area, { touches, changedTouches: touches });
      fireEvent.touchEnd(area, { changedTouches: [{ clientX: 120, clientY: 10 }] });
    };

    swipeRight();
    expect(viewer.getByRole('img')).toHaveAttribute('src', second);
    fireEvent.load(viewer.getByRole('img'));
    fireEvent.click(viewer.getByRole('button', { name: 'تكبير' }));
    expect(viewer.getByText('200%')).toBeVisible();
    swipeRight();
    expect(viewer.getByRole('img')).toHaveAttribute('src', second);
    fireEvent.keyDown(dialog, { key: 'ArrowLeft' });
    expect(viewer.getByRole('img')).toHaveAttribute('src', third);
    expect(viewer.getByText('100%')).toBeVisible();
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    expect(viewer.getByRole('img')).toHaveAttribute('src', second);
  });

  it('keeps navigation available on a failed photo without displaying the URL', () => {
    render(<RequestMediaGallery urls={[`${first}?signature=private`, second]} previewLang="en" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open photo 1 of 2' }));
    const viewer = within(screen.getByRole('dialog'));
    fireEvent.error(viewer.getByRole('img'));
    expect(viewer.getByRole('alert')).toHaveTextContent('Could not load photo');
    expect(document.body).not.toHaveTextContent('signature');
    expect(viewer.getByRole('button', { name: 'Zoom in' })).toBeDisabled();
    fireEvent.click(viewer.getByRole('button', { name: 'Next photo' }));
    expect(viewer.getByRole('img')).toHaveAttribute('src', second);
    expect(viewer.queryByRole('alert')).toBeNull();
  });

  it('omits navigation for one photo and supports bounded zoom and fit', () => {
    render(<RequestMediaGallery urls={[first]} previewLang="en" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open photo 1 of 1' }));
    const viewer = within(screen.getByRole('dialog'));
    expect(viewer.queryByRole('button', { name: 'Next photo' })).toBeNull();
    fireEvent.load(viewer.getByRole('img'));
    const zoom = viewer.getByRole('button', { name: 'Zoom in' });
    for (let n = 0; n < 3; n++) fireEvent.click(zoom);
    expect(zoom).toBeDisabled();
    expect(viewer.getByText('400%')).toBeVisible();
    fireEvent.click(viewer.getByRole('button', { name: 'Fit photo' }));
    expect(viewer.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
    expect(viewer.getByText('100%')).toBeVisible();
    fireEvent.click(viewer.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
