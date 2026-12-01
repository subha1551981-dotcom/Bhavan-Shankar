import { FormEvent, useState } from 'react';
import { FileUp, GitCompare, UploadCloud } from 'lucide-react';
import { api } from '../api/client';
import type { AuthUser, IncidentOverview } from '../types';

interface SatelliteUavViewProps {
  overview: IncidentOverview;
  currentUser: AuthUser | null;
  onRefresh: () => Promise<void>;
  onRequireAuth: () => void;
}

export function SatelliteUavView({
  overview,
  currentUser,
  onRefresh,
  onRequireAuth,
}: SatelliteUavViewProps) {
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [gnssLat, setGnssLat] = useState('12.9830');
  const [gnssLng, setGnssLng] = useState('80.2235');
  const [altitudeM, setAltitudeM] = useState('120');
  const [pitchDeg, setPitchDeg] = useState('-85');
  const [yawDeg, setYawDeg] = useState('0');
  const [sampleFps, setSampleFps] = useState('1.0');
  const [omitGps, setOmitGps] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const [datasetFile, setDatasetFile] = useState<File | null>(null);
  const [datasetStatus, setDatasetStatus] = useState<string | null>(null);
  const [datasetError, setDatasetError] = useState<string | null>(null);

  const [beforeFile, setBeforeFile] = useState<File | null>(null);
  const [afterFile, setAfterFile] = useState<File | null>(null);
  const [sliderPct, setSliderPct] = useState(50);
  const [compareResult, setCompareResult] = useState<{
    before_url: string;
    after_url: string;
    diff_image_url: string;
    changed_area_pct: number;
    major_change_clusters: number;
    processing_ms: number;
  } | null>(null);
  const [compareError, setCompareError] = useState<string | null>(null);

  async function handleMediaUpload(e: FormEvent) {
    e.preventDefault();
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (!mediaFile) return;

    setUploading(true);
    setUploadStatus(null);
    setUploadError(null);
    try {
      const fd = new FormData();
      fd.append('file', mediaFile);
      fd.append('sample_fps', sampleFps);
      if (!omitGps) {
        fd.append(
          'camera_json',
          JSON.stringify({
            gnss_lat: Number(gnssLat),
            gnss_lng: Number(gnssLng),
            altitude_m: Number(altitudeM),
            pitch_deg: Number(pitchDeg),
            yaw_deg: Number(yawDeg),
          })
        );
      }
      const res = await api.uploadMedia(overview.incident.id, fd);
      setUploadStatus(
        res.queued
          ? `Video queued for background frame sampling (${sampleFps} fps).`
          : `Processed image with ${res.detections.length} real CV detections.`
      );
      await onRefresh();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  }

  async function handleDatasetUpload(e: FormEvent) {
    e.preventDefault();
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (!datasetFile) return;
    setDatasetStatus(null);
    setDatasetError(null);
    try {
      const fd = new FormData();
      fd.append('file', datasetFile);
      const res = await api.uploadDataset(overview.incident.id, fd);
      setDatasetStatus(
        `Ingested ${res.filename}: ${res.facilities_added} facilities, ${res.roads_added} roads, ${res.flood_zones_added} flood polygons.`
      );
      await onRefresh();
    } catch (err) {
      setDatasetError(err instanceof Error ? err.message : 'Dataset import failed.');
    }
  }

  async function handleCompare(e: FormEvent) {
    e.preventDefault();
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (!beforeFile || !afterFile) return;
    setCompareError(null);
    try {
      const fd = new FormData();
      fd.append('before_file', beforeFile);
      fd.append('after_file', afterFile);
      const res = await api.compareBeforeAfter(overview.incident.id, fd);
      setCompareResult(res);
    } catch (err) {
      setCompareError(err instanceof Error ? err.message : 'Comparison failed.');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold text-white">Satellite, UAV & GIS Data Intake</h2>
        <p className="text-sm text-slate-400 mt-1">
          Upload aerial imagery, drone videos (with configurable FPS sampling), GeoJSON/CSV layers, or before-and-after pairs for deterministic OpenCV/YOLO analysis.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Media Upload Form */}
        <form
          onSubmit={handleMediaUpload}
          className="bg-[#111A2E] border border-[#233352] rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <UploadCloud className="w-4 h-4 text-blue-400" aria-hidden="true" />
            <h3 className="text-base font-semibold text-white">Satellite / UAV Image & Video Upload</h3>
          </div>

          <div>
            <label htmlFor="uav-file" className="block text-xs font-medium text-slate-300 mb-1.5">
              Select Image (JPG/PNG/TIFF/WEBP, max 25 MB) or Video (MP4/MOV/AVI, max 150 MB)
            </label>
            <input
              id="uav-file"
              type="file"
              accept=".jpg,.jpeg,.png,.webp,.tif,.tiff,.mp4,.mov,.avi,.mkv"
              required
              onChange={(e) => setMediaFile(e.target.files?.[0] ?? null)}
              className="w-full text-xs text-slate-300 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-[#17233B] file:text-slate-200"
            />
          </div>

          <div className="flex items-center gap-2">
            <input
              id="omit-gps"
              type="checkbox"
              checked={omitGps}
              onChange={(e) => setOmitGps(e.target.checked)}
              className="rounded border-[#233352]"
            />
            <label htmlFor="omit-gps" className="text-xs text-slate-300">
              Simulate missing GPS metadata (tests un-georeferenced fallback without coordinate fabrication)
            </label>
          </div>

          {!omitGps && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="gnss-lat" className="block text-xs text-slate-400 mb-1">
                  GNSS Lat
                </label>
                <input
                  id="gnss-lat"
                  type="number"
                  step="any"
                  value={gnssLat}
                  onChange={(e) => setGnssLat(e.target.value)}
                  className="w-full px-2.5 py-2 bg-[#08101E] border border-[#233352] rounded-lg text-xs font-mono text-white"
                />
              </div>
              <div>
                <label htmlFor="gnss-lng" className="block text-xs text-slate-400 mb-1">
                  GNSS Lng
                </label>
                <input
                  id="gnss-lng"
                  type="number"
                  step="any"
                  value={gnssLng}
                  onChange={(e) => setGnssLng(e.target.value)}
                  className="w-full px-2.5 py-2 bg-[#08101E] border border-[#233352] rounded-lg text-xs font-mono text-white"
                />
              </div>
              <div>
                <label htmlFor="cam-alt" className="block text-xs text-slate-400 mb-1">
                  Altitude (m)
                </label>
                <input
                  id="cam-alt"
                  type="number"
                  step="1"
                  value={altitudeM}
                  onChange={(e) => setAltitudeM(e.target.value)}
                  className="w-full px-2.5 py-2 bg-[#08101E] border border-[#233352] rounded-lg text-xs font-mono text-white"
                />
              </div>
              <div>
                <label htmlFor="cam-pitch" className="block text-xs text-slate-400 mb-1">
                  Pitch (deg)
                </label>
                <input
                  id="cam-pitch"
                  type="number"
                  min="-90"
                  max="0"
                  value={pitchDeg}
                  onChange={(e) => setPitchDeg(e.target.value)}
                  className="w-full px-2.5 py-2 bg-[#08101E] border border-[#233352] rounded-lg text-xs font-mono text-white"
                />
              </div>
              <div>
                <label htmlFor="cam-yaw" className="block text-xs text-slate-400 mb-1">
                  Yaw (deg)
                </label>
                <input
                  id="cam-yaw"
                  type="number"
                  value={yawDeg}
                  onChange={(e) => setYawDeg(e.target.value)}
                  className="w-full px-2.5 py-2 bg-[#08101E] border border-[#233352] rounded-lg text-xs font-mono text-white"
                />
              </div>
              <div>
                <label htmlFor="video-fps" className="block text-xs text-slate-400 mb-1">
                  Video Sample FPS
                </label>
                <input
                  id="video-fps"
                  type="number"
                  step="0.5"
                  min="0.2"
                  max="5.0"
                  value={sampleFps}
                  onChange={(e) => setSampleFps(e.target.value)}
                  className="w-full px-2.5 py-2 bg-[#08101E] border border-[#233352] rounded-lg text-xs font-mono text-white"
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={uploading || !mediaFile}
            className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-semibold rounded-lg min-h-[44px]"
          >
            {uploading ? 'Running Vision & Georeferencing...' : 'Analyze Media'}
          </button>

          {uploadStatus && (
            <p role="status" className="text-xs text-emerald-400 bg-emerald-950/40 border border-emerald-900/60 rounded-lg p-2.5">
              {uploadStatus}
            </p>
          )}
          {uploadError && (
            <p role="alert" className="text-xs text-red-400 bg-red-950/40 border border-red-900/60 rounded-lg p-2.5">
              {uploadError}
            </p>
          )}
        </form>

        {/* GIS GeoJSON / CSV Ingestion */}
        <form
          onSubmit={handleDatasetUpload}
          className="bg-[#111A2E] border border-[#233352] rounded-xl p-5 space-y-4 flex flex-col justify-between"
        >
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <FileUp className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              <h3 className="text-base font-semibold text-white">GeoJSON & CSV GIS Dataset Import</h3>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Import hospital, shelter, road network, or flood polygon datasets. Shapely immediately recalculates blocked road proximity and facility accessibility.
            </p>
            <div>
              <label htmlFor="gis-file" className="block text-xs font-medium text-slate-300 mb-1.5">
                Select GeoJSON or CSV File (max 20 MB)
              </label>
              <input
                id="gis-file"
                type="file"
                accept=".geojson,.json,.csv"
                required
                onChange={(e) => setDatasetFile(e.target.files?.[0] ?? null)}
                className="w-full text-xs text-slate-300 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-[#17233B] file:text-slate-200"
              />
            </div>
            {datasetStatus && (
              <p role="status" className="text-xs text-emerald-400 bg-emerald-950/40 border border-emerald-900/60 rounded-lg p-2.5">
                {datasetStatus}
              </p>
            )}
            {datasetError && (
              <p role="alert" className="text-xs text-red-400 bg-red-950/40 border border-red-900/60 rounded-lg p-2.5">
                {datasetError}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={!datasetFile}
            className="w-full py-2.5 px-4 bg-[#17233B] hover:bg-[#1E2E4E] disabled:opacity-50 border border-[#233352] text-white text-sm font-semibold rounded-lg min-h-[44px]"
          >
            Import GIS Layer
          </button>
        </form>
      </div>

      {/* Before / After Comparison Tool */}
      <section className="bg-[#111A2E] border border-[#233352] rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <GitCompare className="w-4 h-4 text-amber-400" aria-hidden="true" />
          <h3 className="text-base font-semibold text-white">Before & After Disaster Change Detection</h3>
        </div>

        <form onSubmit={handleCompare} className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
          <div>
            <label htmlFor="before-img" className="block text-xs text-slate-300 mb-1.5">
              Pre-Disaster Image
            </label>
            <input
              id="before-img"
              type="file"
              accept=".jpg,.jpeg,.png,.webp"
              required
              onChange={(e) => setBeforeFile(e.target.files?.[0] ?? null)}
              className="w-full text-xs text-slate-300 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-[#17233B] file:text-slate-200"
            />
          </div>
          <div>
            <label htmlFor="after-img" className="block text-xs text-slate-300 mb-1.5">
              Post-Disaster Image
            </label>
            <input
              id="after-img"
              type="file"
              accept=".jpg,.jpeg,.png,.webp"
              required
              onChange={(e) => setAfterFile(e.target.files?.[0] ?? null)}
              className="w-full text-xs text-slate-300 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-[#17233B] file:text-slate-200"
            />
          </div>
          <button
            type="submit"
            disabled={!beforeFile || !afterFile}
            className="py-2.5 px-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-semibold rounded-lg min-h-[44px]"
          >
            Compute Change Map
          </button>
        </form>

        {compareError && (
          <p role="alert" className="text-xs text-red-400">
            {compareError}
          </p>
        )}

        {compareResult && (
          <div className="space-y-4 pt-2">
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300 font-mono tabular-nums">
              <span>Changed Area: {compareResult.changed_area_pct}%</span>
              <span aria-hidden="true">·</span>
              <span>Major Clusters: {compareResult.major_change_clusters}</span>
              <span aria-hidden="true">·</span>
              <span>OpenCV Runtime: {compareResult.processing_ms} ms</span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label htmlFor="compare-slider" className="block text-xs text-slate-400">
                  Interactive Split Slider ({sliderPct}% Pre-Disaster / {100 - sliderPct}% Post-Disaster)
                </label>
                <input
                  id="compare-slider"
                  type="range"
                  min="0"
                  max="100"
                  value={sliderPct}
                  onChange={(e) => setSliderPct(Number(e.target.value))}
                  className="w-full"
                />
                <div className="relative h-64 rounded-lg overflow-hidden border border-[#233352] bg-[#08101E]">
                  <img
                    src={compareResult.after_url}
                    alt="Post-disaster imagery"
                    referrerPolicy="no-referrer"
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                  <img
                    src={compareResult.before_url}
                    alt="Pre-disaster imagery"
                    referrerPolicy="no-referrer"
                    style={{ clipPath: `inset(0 ${100 - sliderPct}% 0 0)` }}
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs text-slate-400">Deterministic Change Overlay (Highlighted Regions)</p>
                <div className="h-64 rounded-lg overflow-hidden border border-[#233352] bg-[#08101E]">
                  <img
                    src={compareResult.diff_image_url}
                    alt="Computed change overlay highlighting structural and inundation shifts"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
