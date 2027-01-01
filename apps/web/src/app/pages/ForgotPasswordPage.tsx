import { Navigate, useLocation, useNavigate } from 'react-router';
import * as authApi from '../../lib/auth-api';
import { sanitizeAuthReturnTo } from '../../lib/auth-return-to';
import { useAuthExperience } from '../../lib/use-auth-experience';
import { ForgotPasswordScreen } from '../components/auth/ForgotPasswordScreen';
import { AuthConfigurationGate } from '../components/auth/AuthConfigurationGate';

export default function ForgotPasswordPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as {
    app?: 'seeker' | 'provider' | 'admin';
    returnTo?: string;
  } | null;
  const returnTo = sanitizeAuthReturnTo(state?.returnTo);
  const experience = useAuthExperience({ explicit: state?.app, returnTo });
  return (
    <AuthConfigurationGate experience={experience} requireConfirmation>
      {(channel) =>
        channel === 'whatsapp' ? (
          <Navigate to="/login" replace state={{ app: experience.id, returnTo }} />
        ) : (
          <ForgotPasswordScreen
            experience={experience}
            onBack={() => navigate('/login', { state: { app: experience.id, returnTo } })}
            onSubmit={async (email) => {
              await authApi.forgotPassword(email);
            }}
          />
        )
      }
    </AuthConfigurationGate>
  );
}
