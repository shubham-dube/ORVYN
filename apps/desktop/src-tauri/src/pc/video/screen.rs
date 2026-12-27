//! One screen as NV12 pictures, only when it changed: copied, scaled and converted on the graphics card.
use windows::core::{Interface, BOOL};
use windows::Win32::Foundation::{HMODULE, POINT, RECT};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_UNKNOWN;
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::Common::*;
use windows::Win32::Graphics::Dxgi::*;
use windows::Win32::UI::HiDpi::{SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};

type Win<T> = windows::core::Result<T>;

/// Luma, then colour at half the size; no padding.
pub struct Picture {
    pub w: usize,
    pub h: usize,
    pub data: Vec<u8>,
}

pub struct Screen {
    context: ID3D11DeviceContext,
    video: ID3D11VideoContext,
    dupl: IDXGIOutputDuplication,
    desk: ID3D11Texture2D,
    processor: ID3D11VideoProcessor,
    from: ID3D11VideoProcessorInputView,
    nv12: ID3D11Texture2D,
    to: ID3D11VideoProcessorOutputView,
    staging: ID3D11Texture2D,
    pub w: u32,
    pub h: u32,
    /// where it lies on the desktop, in pixels
    pub rect: RECT,
    pointer: Option<POINT>,
    /// the last picture without the pointer
    clean: Vec<u8>,
}

/// The screen with the start menu, as (adapter, output).
fn main_output() -> Win<(IDXGIAdapter1, IDXGIOutput1, DXGI_OUTPUT_DESC)> {
    unsafe {
        let f: IDXGIFactory1 = CreateDXGIFactory1()?;
        let mut first = None;
        for a in (0..).map_while(|i| f.EnumAdapters1(i).ok()) {
            for o in (0..).map_while(|i| a.EnumOutputs(i).ok()) {
                let d = o.GetDesc()?;
                if !d.AttachedToDesktop.as_bool() {
                    continue;
                }
                let one = (a.clone(), o.cast()?, d);
                if d.DesktopCoordinates.left == 0 && d.DesktopCoordinates.top == 0 {
                    return Ok(one);
                }
                first.get_or_insert(one);
            }
        }
        first.ok_or_else(|| DXGI_ERROR_NOT_FOUND.into())
    }
}

impl Screen {
    /// At most `wide` pixels across.
    pub fn open(wide: u32) -> Win<Self> {
        unsafe {
            SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let (adapter, output, desc) = main_output()?;
            let (mut device, mut context) = (None, None);
            D3D11CreateDevice(
                &adapter,
                D3D_DRIVER_TYPE_UNKNOWN,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )?;
            let (device, context): (ID3D11Device, ID3D11DeviceContext) = (device.unwrap(), context.unwrap());
            let dupl = output.DuplicateOutput(&device)?;
            let rect = desc.DesktopCoordinates;
            let d = dupl.GetDesc();
            if !matches!(d.Rotation, DXGI_MODE_ROTATION_IDENTITY | DXGI_MODE_ROTATION_UNSPECIFIED) {
                return Err(DXGI_ERROR_UNSUPPORTED.into()); // a turned screen goes the old way
            }
            let (sw, sh) = (d.ModeDesc.Width, d.ModeDesc.Height);
            let w = sw.min(wide.clamp(320, 1920)) & !1;
            let h = (sh * w / sw) & !1;

            let texture = |w, h, format, usage, bind: u32, cpu: u32| -> Win<ID3D11Texture2D> {
                let mut t = None;
                device.CreateTexture2D(
                    &D3D11_TEXTURE2D_DESC {
                        Width: w,
                        Height: h,
                        MipLevels: 1,
                        ArraySize: 1,
                        Format: format,
                        SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
                        Usage: usage,
                        BindFlags: bind,
                        CPUAccessFlags: cpu,
                        MiscFlags: 0,
                    },
                    None,
                    Some(&mut t),
                )?;
                Ok(t.unwrap())
            };
            let target = D3D11_BIND_RENDER_TARGET.0 as u32;
            let desk = texture(sw, sh, DXGI_FORMAT_B8G8R8A8_UNORM, D3D11_USAGE_DEFAULT, target, 0)?;
            let nv12 = texture(w, h, DXGI_FORMAT_NV12, D3D11_USAGE_DEFAULT, target, 0)?;
            let staging = texture(
                w,
                h,
                DXGI_FORMAT_NV12,
                D3D11_USAGE_STAGING,
                0,
                D3D11_CPU_ACCESS_READ.0 as u32,
            )?;

            let vd: ID3D11VideoDevice = device.cast()?;
            let video: ID3D11VideoContext = context.cast()?;
            let rate = DXGI_RATIONAL {
                Numerator: 60,
                Denominator: 1,
            };
            let kinds = vd.CreateVideoProcessorEnumerator(&D3D11_VIDEO_PROCESSOR_CONTENT_DESC {
                InputFrameFormat: D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
                InputFrameRate: rate,
                InputWidth: sw,
                InputHeight: sh,
                OutputFrameRate: rate,
                OutputWidth: w,
                OutputHeight: h,
                Usage: D3D11_VIDEO_USAGE_PLAYBACK_NORMAL,
            })?;
            let processor = vd.CreateVideoProcessor(&kinds, 0)?;
            let mut from = None;
            vd.CreateVideoProcessorInputView(
                &desk,
                &kinds,
                &D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC {
                    FourCC: 0,
                    ViewDimension: D3D11_VPIV_DIMENSION_TEXTURE2D,
                    ..Default::default()
                },
                Some(&mut from),
            )?;
            let mut to = None;
            vd.CreateVideoProcessorOutputView(
                &nv12,
                &kinds,
                &D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC {
                    ViewDimension: D3D11_VPOV_DIMENSION_TEXTURE2D,
                    ..Default::default()
                },
                Some(&mut to),
            )?;
            // full-range RGB in; BT.709, 16 to 235 out
            video.VideoProcessorSetStreamColorSpace(&processor, 0, &D3D11_VIDEO_PROCESSOR_COLOR_SPACE { _bitfield: 0 });
            video.VideoProcessorSetOutputColorSpace(
                &processor,
                &D3D11_VIDEO_PROCESSOR_COLOR_SPACE {
                    _bitfield: 1 << 2 | 1 << 4,
                },
            );
            video.VideoProcessorSetStreamAutoProcessingMode(&processor, 0, false);
            Ok(Self {
                context,
                video,
                dupl,
                desk,
                processor,
                from: from.unwrap(),
                nv12,
                to: to.unwrap(),
                staging,
                w,
                h,
                rect,
                pointer: None,
                clean: vec![],
            })
        }
    }

    /// Whether something changed within `wait` ms. An error: open it again (another resolution, the sign-in screen).
    pub fn next(&mut self, wait: u32, into: &mut Picture) -> Win<bool> {
        unsafe {
            let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
            let mut res = None;
            match self.dupl.AcquireNextFrame(wait, &mut info, &mut res) {
                Ok(()) => {}
                Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT => return Ok(false),
                Err(e) => return Err(e),
            }
            let drawn = info.LastPresentTime != 0 || self.clean.is_empty();
            if drawn {
                if let Some(r) = &res {
                    self.context.CopyResource(&self.desk, &r.cast::<ID3D11Texture2D>()?);
                }
            }
            let moved = info.LastMouseUpdateTime != 0;
            if moved {
                self.pointer = info
                    .PointerPosition
                    .Visible
                    .as_bool()
                    .then_some(info.PointerPosition.Position);
            }
            self.dupl.ReleaseFrame()?;
            if !drawn && !moved {
                return Ok(false);
            }
            if drawn {
                self.convert()?;
            }
        }
        into.w = self.w as usize;
        into.h = self.h as usize;
        into.data.clone_from(&self.clean);
        if let Some(p) = self.pointer {
            let wide = (self.rect.right - self.rect.left).max(1);
            let k = f64::from(self.w) / f64::from(wide);
            arrow(into, (f64::from(p.x) * k) as i32, (f64::from(p.y) * k) as i32);
        }
        Ok(true)
    }

    unsafe fn convert(&mut self) -> Win<()> {
        let mut stream = D3D11_VIDEO_PROCESSOR_STREAM {
            Enable: BOOL(1),
            pInputSurface: std::mem::ManuallyDrop::new(Some(self.from.clone())),
            ..Default::default()
        };
        let done = self
            .video
            .VideoProcessorBlt(&self.processor, &self.to, 0, std::slice::from_ref(&stream));
        std::mem::ManuallyDrop::drop(&mut stream.pInputSurface);
        done?;
        self.context.CopyResource(&self.staging, &self.nv12);
        let mut m = D3D11_MAPPED_SUBRESOURCE::default();
        self.context.Map(&self.staging, 0, D3D11_MAP_READ, 0, Some(&mut m))?;
        let (w, h, pitch) = (self.w as usize, self.h as usize, m.RowPitch as usize);
        self.clean.resize(w * h * 3 / 2, 0);
        for (y, row) in self.clean.chunks_exact_mut(w).enumerate() {
            std::ptr::copy_nonoverlapping(m.pData.cast::<u8>().add(y * pitch), row.as_mut_ptr(), w);
        }
        self.context.Unmap(&self.staging, 0);
        debug_assert_eq!(self.clean.len(), w * h * 3 / 2);
        Ok(())
    }
}

/// The pointer is not part of what the card copies, so one is drawn: black edge, white inside.
const ARROW: [&str; 17] = [
    "X           ",
    "XX          ",
    "X.X         ",
    "X..X        ",
    "X...X       ",
    "X....X      ",
    "X.....X     ",
    "X......X    ",
    "X.......X   ",
    "X........X  ",
    "X.....XXXXX ",
    "X..X..X     ",
    "X.X X..X    ",
    "XX  X..X    ",
    "X    X..X   ",
    "     X..X   ",
    "      XX    ",
];
fn arrow(p: &mut Picture, x: i32, y: i32) {
    let (w, h) = (p.w as i32, p.h as i32);
    for (dy, row) in ARROW.iter().enumerate() {
        for (dx, c) in row.bytes().enumerate() {
            let (px, py) = (x + dx as i32, y + dy as i32);
            if c == b' ' || px < 0 || py < 0 || px >= w || py >= h {
                continue;
            }
            let (px, py) = (px as usize, py as usize);
            p.data[py * p.w + px] = if c == b'X' { 16 } else { 235 };
            let uv = p.w * p.h + (py / 2) * p.w + (px & !1);
            p.data[uv] = 128;
            p.data[uv + 1] = 128;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_pointer_stays_inside_the_picture() {
        let mut p = Picture {
            w: 32,
            h: 20,
            data: vec![90; 32 * 20 * 3 / 2],
        };
        for (x, y) in [(-5, -5), (0, 0), (30, 18), (31, 19), (400, 400)] {
            arrow(&mut p, x, y);
        }
        assert_eq!(p.data[0], 16);
        assert_eq!(p.data[32 * 20], 128);
        assert_eq!(p.data.len(), 32 * 20 * 3 / 2);
    }
}
