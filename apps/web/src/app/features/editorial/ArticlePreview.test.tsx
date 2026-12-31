import { expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { guideArt, guidePictureAfter } from '@homeservicemarketplace/contracts';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { newDraft } from './article-form';
import ArticlePreview from './ArticlePreview';

const slug = 'aleppo-water-pressure';
const source = 'https://sana.sy/governorates/aleppo/2671402/';
const blocks = [
  'تأخر وصول المياه إلى بعض الطوابق.',
  '## تجربة الضخ',
  'بدأت تجربة الضخ في الأحياء الشرقية.',
  'يحتاج الخط إلى وقت حتى يمتلئ.',
  '## متابعة التغذية',
  'دوّن ساعة وصول المياه.',
  'قارن الملاحظات مع جيرانك.',
  '## المصدر',
  source,
];

function preview(address: string) {
  const draft = { ...newDraft, slug: address, body: blocks.join('\n\n') };
  render(
    <LanguageProvider>
      <ArticlePreview draft={draft} />
    </LanguageProvider>,
  );
}

it('previews both local images with a caption and keeps the source inactive', () => {
  preview(slug);
  const art = guideArt(slug);
  const [cover, inside] = screen.getAllByRole('img', { name: /\S/u });
  expect(cover).toHaveAttribute('src', '/bamrak/journal/aleppo-water-pressure-cover.webp');
  expect(cover).toHaveAttribute('alt', art?.coverAlt);
  expect(inside).toHaveAttribute('src', '/bamrak/journal/aleppo-water-pressure-inside.webp');
  expect(inside).toHaveAttribute('alt', art?.insideAlt);
  const figure = screen.getByRole('figure');
  expect(figure).toContainElement(inside);
  expect(figure.querySelector('figcaption')?.textContent).toBe(art?.caption);
  expect(figure.previousElementSibling).toHaveTextContent(blocks[guidePictureAfter(blocks) - 1]);
  expect(screen.getByText(source)).toHaveAttribute('dir', 'ltr');
  expect(screen.queryByRole('link')).toBeNull();
});

it('retains the category cover without an inline illustration for ordinary drafts', () => {
  preview('home-budget');
  expect(screen.getByRole('article').querySelector('img')).toHaveAttribute(
    'src',
    '/bamrak/journal/planning.webp',
  );
  expect(screen.queryByRole('figure')).toBeNull();
});
