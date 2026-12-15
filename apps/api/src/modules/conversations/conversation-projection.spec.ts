import { otherParticipant } from './conversation-projection';

describe('conversation participant privacy', () => {
  it('omits contact details even in a provider name, initials or external avatar', () => {
    const peer = otherParticipant('SEEKER', {
      role: 'PROVIDER',
      userId: 'private',
      providerProfileId: 'private-profile',
      provider: {
        displayName: 'حسن ٠٩١٢٣٤٥٦٧٨',
        initials: 'wa.me/contact',
        avatarUrl: 'https://example.test/contact',
        profileImageUrl: null,
      },
      user: { firstName: 'Private', lastName: 'Account' },
    });
    expect(peer).toEqual({ displayName: 'Provider', initials: 'P', avatarUrl: null });
  });

  it('never promotes customer contact details into the thread header', () => {
    const peer = otherParticipant('PROVIDER', {
      role: 'SEEKER',
      userId: 'private',
      providerProfileId: null,
      provider: null,
      user: { firstName: 'test@example.test', lastName: '+963 912 345 678' },
    });
    expect(peer).toEqual({ displayName: 'Customer', initials: 'C', avatarUrl: null });
  });
});
