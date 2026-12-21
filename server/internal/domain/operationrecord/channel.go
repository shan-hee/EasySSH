package operationrecord

import "context"

// Channel identifies the trusted entry point. It does not grant access and
// is independent of the actor and the manual/share/automation source.
type channelKey struct{}

func WithChannel(ctx context.Context, channel string) context.Context {
	return context.WithValue(ctx, channelKey{}, channel)
}

func Channel(ctx context.Context) string {
	channel, _ := ctx.Value(channelKey{}).(string)
	return channel
}
