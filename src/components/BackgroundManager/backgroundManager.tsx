import React, { useState, useRef, useCallback, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { BackgroundManagerProps, VIDEO_UPLOAD_CONSTRAINTS } from '../../types/common';
import { validateImageFile, fileToDataURL, canPlayVideo } from '../../utils/helpers';
import {
  createVideoMarker,
  isVideoBackground,
  saveBackgroundVideo,
} from '../../utils/videoStorage';
import { addWidgetRemovalListener } from '../../utils/widgetEvents';
import styles from './backgroundManager.module.css';
import chromeStorage, { SerializedWidget } from '@/utils/chromeStorage';
import GeminiService from '@/services/geminiService';

const BackgroundManager: React.FC<BackgroundManagerProps> = ({
  onBackgroundChange,
  isLocked,
  widgetId,
  providerName,
  isAIEnabled,
}: BackgroundManagerProps) => {
  const { t } = useTranslation();
  const [uploadedImage, setUploadedImage] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const [backgroundSize, setBackgroundSize] = useState<string>('auto');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiKey, setAiKey] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileSelect = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  useEffect(() => {
    setError(null);
    if (!widgetId) return;

    const doWork = async () => {
      const widget = await chromeStorage.getWidgetData(widgetId);
      const serializedWidget = widget as unknown as SerializedWidget;

      // Always load backgroundSize
      const storedSize =
        typeof serializedWidget.props?.backgroundSize === 'string'
          ? serializedWidget.props.backgroundSize
          : 'auto';
      setBackgroundSize(storedSize);

      // Load metadata
      const widgetMetaData = await chromeStorage.getWidgetMetaData(widgetId);
      if (widgetMetaData && typeof widgetMetaData === 'object') {
        const lastRefreshValue = (widgetMetaData as Record<string, unknown>)['lastRefresh'];
        const lastRefreshDateTime =
          typeof lastRefreshValue === 'string' ? new Date(lastRefreshValue) : null;
        setLastRefresh(lastRefreshDateTime);
        // A video marker is restored so that the video can still be removed after a reload
        const storedBackground = (widgetMetaData as Record<string, unknown>)['backgroundImage'];
        if (typeof storedBackground === 'string' && isVideoBackground(storedBackground)) {
          setUploadedImage(storedBackground);
        }
      } else {
        const sixHoursAgo = new Date();
        sixHoursAgo.setHours(sixHoursAgo.getHours() - 6);
        setLastRefresh(sixHoursAgo);
      }
      // Load AI data only if AI is enabled
      if (isAIEnabled) {
        const storedPrompt = serializedWidget.metaData?.['aiPrompt']?.toString() || '';
        const storedKey = await chromeStorage.getProviderConfiguration(providerName);
        setAiPrompt(storedPrompt);
        setAiKey((storedKey as any)?.apiKey || '');
      }
    };
    doWork();
  }, [widgetId, isAIEnabled, providerName]);
  // Add widget removal event listener for cleanup

  useEffect(() => {
    const doWork = async () => {
      // setWidgetMetaData merges, so passing the stored values back would undo a removal
      await chromeStorage.setWidgetMetaData(widgetId, {
        lastRefresh: lastRefresh?.toISOString(),
        aiPrompt: aiPrompt,
      });
    };
    doWork();
  }, [lastRefresh, widgetId, aiPrompt, uploadedImage]);
  useEffect(() => {
    const doWork = async () => {
      if (uploadedImage === null) return;
      const currentWidgetMetaData = await chromeStorage.getWidgetMetaData(widgetId);
      await chromeStorage.setWidgetMetaData(widgetId, {
        ...currentWidgetMetaData,
        lastRefresh: lastRefresh?.toISOString(),
        backgroundImage: uploadedImage,
      });
    };
    doWork();
  }, [widgetId, uploadedImage, lastRefresh]);

  useEffect(() => {
    const doWork = async () => {
      const rawWidgetData = await chromeStorage.getWidgetData(widgetId);
      const storedProps =
        rawWidgetData &&
        typeof rawWidgetData === 'object' &&
        'props' in rawWidgetData &&
        rawWidgetData.props
          ? (rawWidgetData.props as Record<string, unknown>)
          : {};
      const updatedProps = {
        ...storedProps,
        backgroundSize,
      };
      console.log('Updating widget props:', updatedProps);
      await chromeStorage.setWidgetData(widgetId, { props: updatedProps });
    };
    doWork();
  }, [backgroundSize, widgetId]);

  useEffect(() => {
    if (!widgetId) return;

    const removeListener = addWidgetRemovalListener(widgetId, async () => {
      // Cleanup: Remove the background image from storage when widget is removed
      try {
        if (typeof chrome !== 'undefined' && chrome.storage) {
          console.log('Background image storage cleared for widget:', widgetId);
        }

        // Reset background to default if there's a callback
        if (onBackgroundChange) {
          onBackgroundChange('');
        }
      } catch (error) {
        console.error('Failed to cleanup background storage:', error);
      }
    });

    // Cleanup listener when component unmounts
    return removeListener;
  }, [widgetId, onBackgroundChange]);

  const handleFileChange = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      if (!file) return;

      setError(null);
      // Allow the same file to be picked again
      event.target.value = '';

      if (file.type.startsWith('video/')) {
        const allowedTypes = VIDEO_UPLOAD_CONSTRAINTS.ALLOWED_TYPES as readonly string[];
        if (!allowedTypes.includes(file.type)) {
          setError(t('backgroundManager.errors.unsupportedVideo'));
          return;
        }
        if (file.size > VIDEO_UPLOAD_CONSTRAINTS.MAX_SIZE) {
          setError(t('backgroundManager.errors.videoTooLarge'));
          return;
        }

        setIsUploading(true);
        try {
          if (!(await canPlayVideo(file))) {
            setError(t('backgroundManager.errors.unsupportedVideo'));
            return;
          }
          await saveBackgroundVideo(file);
          const marker = createVideoMarker();
          setUploadedImage(marker);
          onBackgroundChange?.(marker);
        } catch (err) {
          setError(t('backgroundManager.errors.failedToSaveVideo'));
          console.error('Video save error:', err);
        } finally {
          setIsUploading(false);
        }
        return;
      }

      // Validate file
      const validation = validateImageFile(file);
      if (!validation.isValid) {
        setError(validation.error || t('backgroundManager.errors.invalidFile'));
        return;
      }

      setIsUploading(true);
      try {
        const imageUrl = await fileToDataURL(file);
        setUploadedImage(imageUrl);
        onBackgroundChange?.(imageUrl);
        setError(null);
      } catch (err) {
        setError(t('backgroundManager.errors.failedToRead'));
        console.error('File read error:', err);
      } finally {
        setIsUploading(false);
      }
    },
    [onBackgroundChange, t]
  );

  const handleRemoveBackground = useCallback(() => {
    setUploadedImage('');
    setError(null);
    onBackgroundChange?.('');
  }, [onBackgroundChange]);

  const handleRestoreDefault = useCallback(() => {
    setUploadedImage('');
    setError(null);
    onBackgroundChange?.('default');
  }, [onBackgroundChange]);

  const renderUploadArea = () => {
    return (
      <div className={styles.uploadContent}>
        <div className={styles.uploadIcon}>📁</div>
        <span className={styles.uploadText}>{t('backgroundManager.upload.clickToUpload')}</span>
        <small className={styles.uploadHint}>
          {t('backgroundManager.upload.supportedFormats')}
        </small>
      </div>
    );
  };

  const renderPreview = () => (
    <div className={styles.previewSection}>
      <div className={styles.imagePreview}>
        {isVideoBackground(uploadedImage!) ? (
          // The video itself is already playing behind the dashboard
          <div className={styles.videoPreview}>🎬</div>
        ) : (
          <img
            src={uploadedImage!}
            alt={t('backgroundManager.upload.previewAlt')}
            className={styles.previewImage}
          />
        )}
        <div className={styles.previewOverlay}>
          <span className={styles.previewLabel}>
            {t('backgroundManager.preview.currentBackground')}
          </span>
        </div>
      </div>
    </div>
  );

  const renderControls = () => {
    if (uploadedImage) {
      return (
        <>
          <button
            className={`${styles.controlBtn} ${styles.changeBtn}`}
            onClick={handleFileSelect}
            title={t('backgroundManager.tooltips.changeBackground')}
          >
            📁 {t('common.buttons.change')}
          </button>
          <button
            className={`${styles.controlBtn} ${styles.defaultBtn}`}
            onClick={handleRestoreDefault}
            title={t('backgroundManager.tooltips.restoreDefault')}
          >
            🎨 {t('common.buttons.default')}
          </button>
          <button
            className={`${styles.controlBtn} ${styles.removeBtn}`}
            onClick={handleRemoveBackground}
            title={t('backgroundManager.tooltips.removeBackground')}
          >
            🗑️ {t('common.buttons.remove')}
          </button>
        </>
      );
    }

    return (
      <button
        className={`${styles.controlBtn} ${styles.defaultBtn}`}
        onClick={handleRestoreDefault}
        title={t('backgroundManager.tooltips.restoreDefault')}
      >
        🎨 {t('backgroundManager.buttons.defaultGradient')}
      </button>
    );
  };

  // Return null if locked (after all hooks have been called)
  if (isLocked) {
    return null;
  }

  const handleAIButtonClick = async (event?: React.SyntheticEvent): Promise<void> => {
    event.preventDefault();
    if (!widgetId) return;

    if (!aiPrompt || !aiKey) {
      setError(t('backgroundManager.errors.aiInputRequired'));
      setIsUploading(false);
      return;
    }

    setIsUploading(true);

    const api = GeminiService.getInstance(aiKey);
    const data = await api.generateResponse(aiPrompt);
    setUploadedImage(data);
    onBackgroundChange?.(data);
    setLastRefresh(new Date());
    setIsUploading(false);
  };

  return (
    <>
      {isUploading && error === null && (
        <div className={styles.uploadContent}>
          <div className={styles.uploadSpinner} />
          <span>{t('common.states.uploading')}</span>
        </div>
      )}

      {!isUploading && (
        <>
          {isAIEnabled && (
            <>
              <label htmlFor="aiPrompt" className={styles.label}>
                {t('backgroundManager.labels.aiPrompt')}
              </label>
              <textarea
                id="aiPrompt"
                className={styles.aiTextarea}
                placeholder={t('backgroundManager.placeholders.aiPrompt')}
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
              />
              <button className={styles.controlBtn} onClick={handleAIButtonClick}>
                {t('backgroundManager.buttons.submit')}
              </button>
            </>
          )}
          {!isAIEnabled && (
            <>
              <div className={styles.uploadSection}>
                {!uploadedImage ? (
                  <div className={styles.uploadArea} onClick={handleFileSelect}>
                    {renderUploadArea()}
                  </div>
                ) : (
                  renderPreview()
                )}
              </div>

              <div className={styles.controlButtons}>{renderControls()}</div>

              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileChange}
                accept="image/*,video/mp4,video/webm"
                style={{ display: 'none' }}
              />
            </>
          )}
          {error && (
            <div
              className="error-message"
              style={{ color: '#ff6b6b', fontSize: '0.8rem', marginTop: '0.5rem' }}
            >
              {error}
            </div>
          )}
        </>
      )}
    </>
  );
};
BackgroundManager.displayName = 'BackgroundManager';
export default BackgroundManager;
