export interface PhoneIdentityRequest {
  phoneNumber: string;
}

export type PhoneEnrollmentRequest = PhoneIdentityRequest;

export interface EmailEnrollmentRequest {
  email: string;
}
