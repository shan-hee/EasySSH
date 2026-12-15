package runtime

import (
	"time"

	"github.com/easyssh/server/internal/domain/aichat/provider"
	"github.com/easyssh/shared/aichatui"
)

func (s *session) appendAssistantDelta(messageID, delta string) {
	for i := range s.messageViews {
		if s.messageViews[i].ID == messageID {
			s.messageViews[i].Content += delta
			return
		}
	}

	s.messageViews = append(s.messageViews, MessageView{
		ID:              messageID,
		Role:            "assistant",
		Content:         delta,
		ExternalContent: s.hasExternalContent(),
		CreatedAt:       time.Now(),
	})
}

func (s *session) appendAssistantReasoningDelta(messageID, delta string) {
	for i := range s.messageViews {
		if s.messageViews[i].ID == messageID {
			s.messageViews[i].Reasoning += delta
			return
		}
	}

	s.messageViews = append(s.messageViews, MessageView{
		ID: messageID, Role: "assistant", Reasoning: delta, CreatedAt: time.Now(), ExternalContent: s.hasExternalContent(),
	})
}

func (s *session) upsertAssistantMessage(messageID, content, reasoning string, usage provider.Usage, metadata provider.ProviderMetadata) {
	external := s.hasExternalContent()
	for i := range s.messageViews {
		if s.messageViews[i].ID == messageID {
			s.messageViews[i].ExternalContent = s.messageViews[i].ExternalContent || external
			// A metadata-only completion must not erase text already streamed.
			if content != "" {
				s.messageViews[i].Content = content
			}
			if reasoning != "" {
				s.messageViews[i].Reasoning = reasoning
			}
			s.messageViews[i].Usage = aichatui.UsageFromProvider(&usage)
			s.messageViews[i].ProviderMetadata = aichatui.MetadataFromProvider(&metadata)
			return
		}
	}

	s.messageViews = append(s.messageViews, MessageView{
		ID: messageID, Role: "assistant", Content: content, Reasoning: reasoning, ExternalContent: external,
		Usage: aichatui.UsageFromProvider(&usage), ProviderMetadata: aichatui.MetadataFromProvider(&metadata), CreatedAt: time.Now(),
	})
}
