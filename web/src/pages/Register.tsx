import { Navigate } from 'react-router-dom';

/** /register (UI-1, CR-1.3): one email flow signs in or creates the account, so this route goes to /login. */
export default function Register() {
  return <Navigate to="/login" replace />;
}
