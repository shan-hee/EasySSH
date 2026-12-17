import { useTranslation } from "react-i18next"
import { PageHeader } from "@/components/page-header"
import { DashboardPageContent } from "@/components/dashboard-page-content"
import { AccountSSHKeys } from "@/components/settings/account-ssh-keys"
import { generateSSHKey, sshKeyApi } from "@/lib/api/ssh-keys"

const sshKeyManagerApi = { ...sshKeyApi, generate: generateSSHKey }

export default function SSHKeysPage() {
  const { t } = useTranslation("accountSettings")

  return (
    <>
      <PageHeader title={t("navSSHKeys")} />
      <DashboardPageContent className="min-h-auto w-full max-w-[var(--dashboard-width)]">
        <AccountSSHKeys api={sshKeyManagerApi} />
      </DashboardPageContent>
    </>
  )
}
