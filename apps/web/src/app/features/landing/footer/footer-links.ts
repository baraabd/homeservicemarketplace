import { marketplaceEntry, type MarketplaceIdentity } from '../app-entry';

// Never reuse a sender address, signup assistance number or payment contact as public support.
export function publicContacts() {
  const email = import.meta.env.VITE_BAMRAK_PUBLIC_EMAIL?.trim() ?? '';
  const phone = import.meta.env.VITE_BAMRAK_PUBLIC_WHATSAPP?.trim() ?? '';
  return {
    email: /^[\w.+-]+@[a-z\d.-]+\.[a-z]{2,}$/i.test(email) ? email : null,
    whatsapp: /^\+[1-9]\d{6,14}$/.test(phone) ? phone : null,
  };
}

export function footerAccess(user: MarketplaceIdentity | null, loading: boolean) {
  const { customer, professional, canApply } = marketplaceEntry(user);
  return {
    request: !loading && (!user || customer),
    join: !loading && (!user || canApply),
    professional: !loading && professional,
    signedIn: !!user,
    support:
      !loading && customer
        ? '/home/support'
        : !loading && professional
          ? '/provider/support'
          : null,
    storeRole: professional && !customer ? 'provider' : 'seeker',
  } as const;
}

export type FooterAccess = ReturnType<typeof footerAccess>;
