import { getBranches } from '@/lib/data';
import BranchesScreen from './BranchesScreen';

// Branches (admin only): phone/hours edits land here via server actions,
// so this segment reads the list per request (established server-wrapper
// pattern). The /admin layout gates non-admin roles.
export const instant = false;

export default function BranchesPage() {
  return <BranchesScreen initialBranches={getBranches()} />;
}
