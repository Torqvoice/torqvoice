'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { AppCard } from '@/components/app-card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { toast } from 'sonner'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { Gauge, Loader2, Save } from 'lucide-react'
import { ReadOnlyBanner, SaveButton, ReadOnlyWrapper } from '../read-only-guard'
import { useSaveSettings } from '../use-save-settings'
import { useUnsavedSettings } from '../unsaved-settings'

export function MaintenanceSettings({ settings }: { settings: Record<string, string> }) {
  const router = useRouter()
  const t = useTranslations('settings')
  const saveSettings = useSaveSettings()
  const [saving, setSaving] = useState(false)

  const unitSystem = settings[SETTING_KEYS.UNIT_SYSTEM] || 'imperial'
  const distUnit = unitSystem === 'metric' ? 'km' : 'mi'

  const [enabled, setEnabled] = useState(
    settings[SETTING_KEYS.PREDICTED_MAINTENANCE_ENABLED] === 'true'
  )
  const [serviceInterval, setServiceInterval] = useState(
    settings[SETTING_KEYS.MAINTENANCE_SERVICE_INTERVAL] || '15000'
  )
  const [approachingThreshold, setApproachingThreshold] = useState(
    settings[SETTING_KEYS.MAINTENANCE_APPROACHING_THRESHOLD] || '1000'
  )

  const markSaved = useUnsavedSettings([enabled, serviceInterval, approachingThreshold], saving)

  const handleSave = async () => {
    setSaving(true)
    const saved = await saveSettings({
      [SETTING_KEYS.PREDICTED_MAINTENANCE_ENABLED]: enabled ? 'true' : 'false',
      [SETTING_KEYS.MAINTENANCE_SERVICE_INTERVAL]: serviceInterval,
      [SETTING_KEYS.MAINTENANCE_APPROACHING_THRESHOLD]: approachingThreshold,
    })
    setSaving(false)
    if (!saved) return
    markSaved()
    router.refresh()
    toast.success(t('maintenance.saved'))
  }

  return (
    <div className="space-y-6">
      <ReadOnlyBanner />
      <ReadOnlyWrapper>
        <AppCard
          id="maintenance-predicted"
          icon={Gauge}
          title={t('maintenance.title')}
          contentClassName="space-y-6"
        >
          <p className="text-sm text-muted-foreground">{t('maintenance.description')}</p>

          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <Label htmlFor="maintenance-enabled">{t('maintenance.enablePredicted')}</Label>
              <p className="text-xs text-muted-foreground">
                {t('maintenance.enablePredictedHint')}
              </p>
            </div>
            <Switch id="maintenance-enabled" checked={enabled} onCheckedChange={setEnabled} />
          </div>

          <Separator />

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="serviceInterval">
                {t('maintenance.serviceInterval', { unit: distUnit })}
              </Label>
              <Input
                id="serviceInterval"
                type="number"
                placeholder="15000"
                value={serviceInterval}
                onChange={(e) => setServiceInterval(e.target.value)}
                disabled={!enabled}
              />
              <p className="text-xs text-muted-foreground">
                {t('maintenance.serviceIntervalHint')}
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="approachingThreshold">
                {t('maintenance.approachingThreshold', { unit: distUnit })}
              </Label>
              <Input
                id="approachingThreshold"
                type="number"
                placeholder="1000"
                value={approachingThreshold}
                onChange={(e) => setApproachingThreshold(e.target.value)}
                disabled={!enabled}
              />
              <p className="text-xs text-muted-foreground">
                {t('maintenance.approachingThresholdHint')}
              </p>
            </div>
          </div>

          <SaveButton>
            <Separator />
            <div className="flex items-center gap-3">
              <Button data-save-shortcut onClick={handleSave} disabled={saving}>
                {saving ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Save className="mr-2 h-4 w-4" />
                )}
                {t('maintenance.saveMaintenance')}
              </Button>
            </div>
          </SaveButton>
        </AppCard>
      </ReadOnlyWrapper>
    </div>
  )
}
