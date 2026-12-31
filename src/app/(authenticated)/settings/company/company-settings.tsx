'use client'

import { useState, useRef } from 'react'
import { useRouter } from 'next/navigation'
import Image from 'next/image'
import { useTranslations } from 'next-intl'
import { AppCard } from '@/components/app-card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { toast } from 'sonner'
import { setSettings } from '@/features/settings/Actions/settingsActions'
import { renameOrganization } from '@/features/team/Actions/renameOrganization'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Building2, ImageIcon, Loader2, Plus, Save, Trash2, Upload } from 'lucide-react'
import { createNewOrganization } from '@/features/team/Actions/createNewOrganization'
import { ReadOnlyBanner, SaveButton, ReadOnlyWrapper } from '../read-only-guard'
import { useSaveSettings } from '../use-save-settings'
import { useUnsavedSettings } from '../unsaved-settings'
import { handleGated } from '@/components/upgrade-gate'

export function CompanySettings({
  settings,
  organizationName,
}: {
  settings: Record<string, string>
  organizationName: string
}) {
  const router = useRouter()
  const t = useTranslations('settings')
  const saveSettings = useSaveSettings()
  const [saving, setSaving] = useState(false)
  const [workshopName, setWorkshopName] = useState(organizationName)
  const [workshopAddress, setWorkshopAddress] = useState(
    settings[SETTING_KEYS.WORKSHOP_ADDRESS] || ''
  )
  const [workshopSlogan, setWorkshopSlogan] = useState(settings[SETTING_KEYS.WORKSHOP_SLOGAN] || '')
  const [workshopPhone, setWorkshopPhone] = useState(settings[SETTING_KEYS.WORKSHOP_PHONE] || '')
  const [workshopEmail, setWorkshopEmail] = useState(settings[SETTING_KEYS.WORKSHOP_EMAIL] || '')
  const [orgNumber, setOrgNumber] = useState(settings[SETTING_KEYS.INVOICE_ORG_NUMBER] || '')
  const [orgNumberLabel, setOrgNumberLabel] = useState(
    settings[SETTING_KEYS.ORG_NUMBER_LABEL] || ''
  )
  // The same value the e-invoicing page edits: one VAT number per workshop.
  const [vatNumber, setVatNumber] = useState(settings[SETTING_KEYS.EINVOICE_VAT_NUMBER] || '')
  const [vatNumberLabel, setVatNumberLabel] = useState(
    settings[SETTING_KEYS.VAT_NUMBER_LABEL] || ''
  )
  const [logoUrl, setLogoUrl] = useState(settings[SETTING_KEYS.COMPANY_LOGO] || '')
  const [uploadingLogo, setUploadingLogo] = useState(false)
  const [showCreateOrg, setShowCreateOrg] = useState(false)
  const [newOrgName, setNewOrgName] = useState('')
  const [creatingOrg, setCreatingOrg] = useState(false)
  const logoInputRef = useRef<HTMLInputElement>(null)
  const markSaved = useUnsavedSettings(
    [
      workshopName,
      workshopAddress,
      workshopSlogan,
      workshopPhone,
      workshopEmail,
      orgNumber,
      orgNumberLabel,
      vatNumber,
      vatNumberLabel,
    ],
    saving
  )
  const handleSave = async () => {
    setSaving(true)
    const [renameResult, settingsResult] = await Promise.all([
      renameOrganization({ name: workshopName }),
      setSettings({
        [SETTING_KEYS.WORKSHOP_ADDRESS]: workshopAddress,
        [SETTING_KEYS.WORKSHOP_SLOGAN]: workshopSlogan,
        [SETTING_KEYS.WORKSHOP_PHONE]: workshopPhone,
        [SETTING_KEYS.WORKSHOP_EMAIL]: workshopEmail,
        [SETTING_KEYS.INVOICE_ORG_NUMBER]: orgNumber,
        [SETTING_KEYS.ORG_NUMBER_LABEL]: orgNumberLabel.trim(),
        [SETTING_KEYS.EINVOICE_VAT_NUMBER]: vatNumber.trim(),
        [SETTING_KEYS.VAT_NUMBER_LABEL]: vatNumberLabel.trim(),
      }),
    ])
    setSaving(false)
    if (!renameResult.success || !settingsResult.success) {
      toast.error(renameResult.error || settingsResult.error || t('company.failedSave'))
      return
    }
    markSaved()
    router.refresh()
    toast.success(t('company.settingsSaved'))
  }
  const handleLogoUpload = async (file: File) => {
    setUploadingLogo(true)
    const toastId = toast.loading(t('company.uploadingLogo'))
    try {
      const formData = new FormData()
      formData.append('file', file)
      const res = await fetch('/api/protected/upload/logo', { method: 'POST', body: formData })
      if (!res.ok) {
        const err = await res.json()
        toast.error(err.error || t('company.failedUploadLogo'), { id: toastId })
        setUploadingLogo(false)
        return
      }
      const data = await res.json()
      if (!(await saveSettings({ [SETTING_KEYS.COMPANY_LOGO]: data.url }))) {
        toast.dismiss(toastId)
        setUploadingLogo(false)
        return
      }
      setLogoUrl(data.url)
      router.refresh()
      toast.success(t('company.logoUpdated'), { id: toastId })
    } catch {
      toast.error(t('company.failedUploadLogo'), { id: toastId })
    }
    setUploadingLogo(false)
  }
  const handleCreateOrg = async () => {
    if (!newOrgName.trim()) return
    setCreatingOrg(true)
    const result = await createNewOrganization({ name: newOrgName.trim() })
    setCreatingOrg(false)
    if (result.success) {
      setShowCreateOrg(false)
      setNewOrgName('')
      router.refresh()
      toast.success(t('company.companyCreated'))
    } else if (!handleGated(result) && result.error) {
      toast.error(result.error)
    }
  }
  const handleRemoveLogo = async () => {
    if (!(await saveSettings({ [SETTING_KEYS.COMPANY_LOGO]: '' }))) return
    setLogoUrl('')
    router.refresh()
  }
  return (
    <div className="space-y-4">
      <ReadOnlyBanner />
      <ReadOnlyWrapper>
        <AppCard id="company-logo" icon={ImageIcon} title={t('company.logoTitle')}>
          <div className="flex items-center gap-4">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted/50">
              {logoUrl ? (
                <Image
                  src={logoUrl}
                  alt={t('company.logoAlt')}
                  width={64}
                  height={64}
                  unoptimized
                  className="object-contain"
                />
              ) : (
                <ImageIcon className="h-6 w-6 text-muted-foreground/50" />
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => logoInputRef.current?.click()}
                disabled={uploadingLogo}
              >
                {uploadingLogo ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="mr-1.5 h-3.5 w-3.5" />
                )}
                {t('company.upload')}
              </Button>
              {logoUrl && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  onClick={handleRemoveLogo}
                >
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                  {t('company.remove')}
                </Button>
              )}
              <span className="text-xs text-muted-foreground">{t('company.logoHint')}</span>
            </div>
            <input
              ref={logoInputRef}
              type="file"
              accept=".jpg,.jpeg,.png,.webp,.svg"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) handleLogoUpload(file)
                e.target.value = ''
              }}
            />
          </div>
        </AppCard>
        <AppCard
          id="company-details"
          icon={Building2}
          title={t('company.detailsTitle')}
          contentClassName="space-y-4"
        >
          <div className="space-y-1">
            <Label htmlFor="workshopName" className="text-xs">
              {t('company.shopName')}
            </Label>
            <Input
              id="workshopName"
              placeholder={t('company.shopNamePlaceholder')}
              value={workshopName}
              onChange={(e) => setWorkshopName(e.target.value)}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="workshopPhone" className="text-xs">
                {t('company.phone')}
              </Label>
              <Input
                id="workshopPhone"
                placeholder={t('company.phonePlaceholder')}
                value={workshopPhone}
                onChange={(e) => setWorkshopPhone(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="workshopEmail" className="text-xs">
                {t('company.email')}
              </Label>
              <Input
                id="workshopEmail"
                type="email"
                placeholder={t('company.emailPlaceholder')}
                value={workshopEmail}
                onChange={(e) => setWorkshopEmail(e.target.value)}
              />
            </div>
          </div>
          {/* Each number with its caption, so the two read as one setting:
              the registration number and the VAT number side by side. */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
              <div className="space-y-1">
                <Label htmlFor="orgNumber" className="text-xs">
                  {t('company.orgNumber')}
                </Label>
                <Input
                  id="orgNumber"
                  placeholder={t('company.orgNumberPlaceholder')}
                  value={orgNumber}
                  onChange={(e) => setOrgNumber(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="orgNumberLabel" className="text-xs">
                  {t('company.orgNumberLabel')}
                </Label>
                <Input
                  id="orgNumberLabel"
                  placeholder={t('company.orgNumberLabelPlaceholder')}
                  value={orgNumberLabel}
                  maxLength={40}
                  onChange={(e) => setOrgNumberLabel(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">{t('company.orgNumberLabelHint')}</p>
              </div>
            </div>
            <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
              <div className="space-y-1">
                <Label htmlFor="vatNumber" className="text-xs">
                  {t('company.vatNumber')}
                </Label>
                <Input
                  id="vatNumber"
                  placeholder={t('company.vatNumberPlaceholder')}
                  value={vatNumber}
                  onChange={(e) => setVatNumber(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">{t('company.vatNumberHint')}</p>
              </div>
              <div className="space-y-1">
                <Label htmlFor="vatNumberLabel" className="text-xs">
                  {t('company.vatNumberLabel')}
                </Label>
                <Input
                  id="vatNumberLabel"
                  placeholder={t('company.vatNumberLabelPlaceholder')}
                  value={vatNumberLabel}
                  maxLength={40}
                  onChange={(e) => setVatNumberLabel(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">{t('company.vatNumberLabelHint')}</p>
              </div>
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="workshopSlogan" className="text-xs">
              {t('company.slogan')}
            </Label>
            <Input
              id="workshopSlogan"
              placeholder={t('company.sloganPlaceholder')}
              maxLength={160}
              value={workshopSlogan}
              onChange={(e) => setWorkshopSlogan(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">{t('company.sloganHint')}</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="workshopAddress" className="text-xs">
              {t('company.address')}
            </Label>
            <Textarea
              id="workshopAddress"
              placeholder={t('company.addressPlaceholder')}
              rows={2}
              value={workshopAddress}
              onChange={(e) => setWorkshopAddress(e.target.value)}
            />
          </div>
        </AppCard>
        <SaveButton>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button data-save-shortcut size="sm" onClick={handleSave} disabled={saving}>
              {saving ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="mr-1.5 h-3.5 w-3.5" />
              )}
              {t('company.saveCompany')}
            </Button>
            <Button
              id="company-add-company"
              variant="outline"
              size="sm"
              onClick={() => setShowCreateOrg(true)}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              {t('company.addNewCompany')}
            </Button>
          </div>
        </SaveButton>
      </ReadOnlyWrapper>
      <Dialog open={showCreateOrg} onOpenChange={setShowCreateOrg}>
        <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>{t('company.addNewCompany')}</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              handleCreateOrg()
            }}
            className="space-y-4"
          >
            <div className="space-y-2">
              <Label htmlFor="settings-org-name">{t('company.companyName')}</Label>
              <Input
                id="settings-org-name"
                placeholder={t('company.companyNamePlaceholder')}
                value={newOrgName}
                onChange={(e) => setNewOrgName(e.target.value)}
                autoFocus
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setShowCreateOrg(false)}>
                {t('company.cancel')}
              </Button>
              <Button type="submit" disabled={creatingOrg || !newOrgName.trim()}>
                {creatingOrg && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {t('company.createCompany')}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
