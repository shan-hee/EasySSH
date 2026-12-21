package dashboard

import (
	"context"
	"github.com/google/uuid"
)

type Service interface {
	GetOverview(context.Context, string) (*Overview, error)
	SetFavorite(context.Context, uuid.UUID, bool) error
	SetDeployment(context.Context, *uuid.UUID) error
}
type service struct{ repo Repository }

func NewService(repo Repository) Service { return &service{repo: repo} }
func (s *service) GetOverview(ctx context.Context, timezone string) (*Overview, error) {
	return s.repo.Overview(ctx, timezone)
}
func (s *service) SetFavorite(ctx context.Context, id uuid.UUID, favorite bool) error {
	return s.repo.SetFavorite(ctx, id, favorite)
}
func (s *service) SetDeployment(ctx context.Context, id *uuid.UUID) error {
	return s.repo.SetDeployment(ctx, id)
}
