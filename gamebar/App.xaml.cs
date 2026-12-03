using System;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Gaming.XboxGameBar;
using Windows.ApplicationModel.Activation;
using Windows.Storage;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;
using Windows.UI.Xaml.Media;
using Windows.UI.Xaml.Media.Imaging;

namespace Fdzl.GameBar
{
    sealed partial class App : Application
    {
        public App() { InitializeComponent(); }

        protected override void OnLaunched(LaunchActivatedEventArgs args)
        {
            if (args.PrelaunchActivated) return;
            Window.Current.Content = new TextBlock {
                Text = "Press Win + G and open FDZL Crosshair from the Widget Menu.",
                Margin = new Thickness(24), TextWrapping = TextWrapping.Wrap
            };
            Window.Current.Activate();
        }

        protected override void OnActivated(IActivatedEventArgs args)
        {
            var activation = args as XboxGameBarWidgetActivatedEventArgs;
            if (activation == null || !activation.IsLaunchActivation) return;

            var window = Window.Current;
            var frame = new Frame();
            window.Content = frame;
            var widget = new XboxGameBarWidget(activation, window.CoreWindow, frame);
            var crosshair = new CrosshairView(widget);
            frame.Content = crosshair;
            window.Closed += (_, __) => crosshair.Dispose();
            window.Activate();
        }
    }

    sealed class CrosshairView : Grid, IDisposable
    {
        private readonly XboxGameBarWidget widget;
        private readonly Image image = new Image { Width = 160, Height = 160, Stretch = Stretch.Uniform,
            HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        private readonly DispatcherTimer timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(250) };
        private readonly StorageFolder folder = ApplicationData.Current.LocalFolder;
        private DateTimeOffset imageModified;
        private DateTimeOffset nextStatus;
        private StorageFile statusFile;
        private bool updating;
        private bool closed;
        private bool wasVisible;
        private bool wasForeground;
        private bool wasActive;

        public CrosshairView(XboxGameBarWidget widget)
        {
            this.widget = widget;
            IsHitTestVisible = false;
            Children.Add(image);
            timer.Tick += Refresh;
            timer.Start();
        }

        private async void Refresh(object sender, object args)
        {
            if (updating || closed) return;
            updating = true;
            try
            {
                var now = DateTimeOffset.UtcNow;
                if (now >= nextStatus)
                {
                    nextStatus = now.AddSeconds(1);
                    if (statusFile == null)
                        statusFile = await folder.CreateFileAsync("widget-status.json", CreationCollisionOption.OpenIfExists);
                    var state = "{\"pinned\":" + (widget.Pinned ? "true" : "false") +
                        ",\"clickThrough\":" + (widget.ClickThroughEnabled ? "true" : "false") + "}";
                    await FileIO.WriteTextAsync(statusFile, state);
                }
                if (!widget.Visible)
                {
                    wasVisible = false;
                    return;
                }
                var lease = await folder.TryGetItemAsync("dayz-active");
                bool foreground = widget.GameBarDisplayMode == XboxGameBarDisplayMode.Foreground;
                bool active = lease != null && DateTimeOffset.UtcNow -
                    (await lease.GetBasicPropertiesAsync()).DateModified < TimeSpan.FromSeconds(4);
                bool center = !wasVisible || (foreground && !wasForeground) || (active && !wasActive);
                wasVisible = true;
                wasForeground = foreground;
                wasActive = active;
                if (center)
                {
                    try { await widget.CenterWindowAsync(); }
                    catch (COMException) { /* Game Bar can reject a move during a display transition. */ }
                    if (closed) return;
                }
                image.Visibility = foreground || active ? Visibility.Visible : Visibility.Collapsed;
                if (image.Visibility == Visibility.Collapsed) return;

                var file = await folder.TryGetItemAsync("crosshair.svg") as StorageFile;
                if (file == null)
                {
                    image.Source = null;
                    imageModified = default(DateTimeOffset);
                    return;
                }
                var modified = (await file.GetBasicPropertiesAsync()).DateModified;
                if (image.Source != null && modified == imageModified) return;
                using (var stream = await file.OpenAsync(FileAccessMode.Read))
                {
                    if (stream.Size > 2 * 1024 * 1024) return;
                    var source = new SvgImageSource();
                    if (await source.SetSourceAsync(stream) == SvgImageSourceLoadStatus.Success && !closed)
                    {
                        image.Source = source;
                        imageModified = modified;
                    }
                }
            }
            catch (IOException) { /* The launcher may replace the file between reads. */ }
            catch (UnauthorizedAccessException) { image.Source = null; }
            finally { updating = false; }
        }

        public void Dispose()
        {
            closed = true;
            timer.Stop();
            timer.Tick -= Refresh;
        }
    }
}
